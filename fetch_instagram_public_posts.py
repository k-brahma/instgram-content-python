#!/usr/bin/env python3
import argparse
import csv
import html
import json
import os
import re
import subprocess
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import requests


USER_AGENT = "Mozilla/5.0"


@dataclass
class PublicPostRecord:
    shortcode: str
    post_type: str
    post_url: str
    canonical_url: str | None
    owner_username: str | None
    owner_id: str | None
    media_id: str | None
    likes: int | None
    comments: int | None
    posted_at_text: str | None
    caption: str | None
    description: str | None
    og_title: str | None
    og_description: str | None
    og_image: str | None


def load_dotenv(dotenv_path: str = ".env") -> None:
    path = Path(dotenv_path)
    if not path.exists():
        return

    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip("'").strip('"')
        os.environ.setdefault(key, value)


def parse_args() -> argparse.Namespace:
    default_username = os.getenv("INSTAGRAM_ID") or os.getenv("INSTAGRAM_USERNAME")
    default_limit = int(os.getenv("INSTAGRAM_LIMIT", "12"))
    default_output_dir = os.getenv("INSTAGRAM_OUTPUT_DIR", "output")
    parser = argparse.ArgumentParser(
        description="Export public Instagram post metadata using Playwright + page meta tags."
    )
    parser.add_argument("username", nargs="?", default=default_username, help="Instagram profile username, without @")
    parser.add_argument("--limit", type=int, default=default_limit, help="Maximum number of posts to export")
    parser.add_argument("--output-dir", default=default_output_dir, help="Output directory")
    args = parser.parse_args()
    if not args.username:
        parser.error("username を指定するか .env に INSTAGRAM_ID を設定してください。")
    return args


def run_playwright(profile_url: str, limit: int) -> list[str]:
    env = os.environ.copy()
    env["PROFILE_URL"] = profile_url
    env["LIMIT"] = str(limit)

    result = subprocess.run(
        [
            "npx",
            "playwright",
            "test",
            "extract_instagram_links.spec.js",
            "--workers=1",
            "--reporter=line",
        ],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    combined_output = "\n".join(part for part in [result.stdout, result.stderr] if part)
    match = re.search(r"POST_LINKS::(\[.*\])", combined_output)
    if not match:
        raise RuntimeError(
            "Playwright から投稿リンクを取得できませんでした。\n"
            f"stdout/stderr:\n{combined_output}"
        )

    links = json.loads(match.group(1))
    if not links:
        raise RuntimeError(
            "投稿リンクが 0 件でした。Instagram 側の一時的なエラーかレート制限の可能性があります。"
        )
    return links


def fetch_html(url: str) -> str:
    last_html = ""
    for attempt in range(1, 4):
        response = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=30)
        response.raise_for_status()
        last_html = response.text
        if "Create an account or log in to Instagram" not in last_html:
            return last_html
        time.sleep(2 * attempt)
    return last_html


def extract_meta_content(html_text: str, attribute: str, key: str) -> str | None:
    patterns = [
        rf'<meta[^>]+{attribute}="{re.escape(key)}"[^>]+content="([^"]*)"',
        rf'<meta[^>]+content="([^"]*)"[^>]+{attribute}="{re.escape(key)}"',
    ]
    for pattern in patterns:
        match = re.search(pattern, html_text, re.IGNORECASE)
        if match:
            return html.unescape(match.group(1))
    return None


def extract_canonical_url(html_text: str) -> str | None:
    patterns = [
        r'<link[^>]+rel="canonical"[^>]+href="([^"]*)"',
        r'<link[^>]+href="([^"]*)"[^>]+rel="canonical"',
    ]
    for pattern in patterns:
        match = re.search(pattern, html_text, re.IGNORECASE)
        if match:
            return html.unescape(match.group(1))
    return None


def parse_description(description: str | None) -> dict[str, Any]:
    if not description:
        return {
            "likes": None,
            "comments": None,
            "owner_username": None,
            "posted_at_text": None,
            "caption": None,
        }

    pattern = re.compile(
        r"(?P<likes>[\d,]+)\s+likes?,\s+"
        r"(?P<comments>[\d,]+)\s+comments?\s+-\s+"
        r"(?P<owner_username>[A-Za-z0-9._]+)\s+on\s+"
        r"(?P<posted_at_text>[^:]+):\s+"
        r'"(?P<caption>.*)"',
        re.DOTALL,
    )
    match = pattern.search(description)
    if not match:
        return {
            "likes": None,
            "comments": None,
            "owner_username": None,
            "posted_at_text": None,
            "caption": None,
        }

    return {
        "likes": int(match.group("likes").replace(",", "")),
        "comments": int(match.group("comments").replace(",", "")),
        "owner_username": match.group("owner_username"),
        "posted_at_text": match.group("posted_at_text").strip(),
        "caption": match.group("caption").strip(),
    }


def parse_post_record(post_url: str, html_text: str) -> PublicPostRecord:
    meta = {
        "description": extract_meta_content(html_text, "name", "description"),
        "og:title": extract_meta_content(html_text, "property", "og:title"),
        "og:description": extract_meta_content(html_text, "property", "og:description"),
        "og:image": extract_meta_content(html_text, "property", "og:image"),
    }
    description = meta["description"] or meta["og:description"]
    parsed_description = parse_description(description)

    shortcode_match = re.search(r"/(p|reel)/([A-Za-z0-9_-]+)/?$", post_url)
    if not shortcode_match:
        raise ValueError(f"shortcode を URL から解析できませんでした: {post_url}")

    media_id_match = re.search(r'media_id":"([0-9]+)', html_text)
    owner_id_match = re.search(r'owner_id":"([0-9]+)', html_text)

    return PublicPostRecord(
        shortcode=shortcode_match.group(2),
        post_type=shortcode_match.group(1),
        post_url=post_url,
        canonical_url=extract_canonical_url(html_text),
        owner_username=parsed_description["owner_username"],
        owner_id=owner_id_match.group(1) if owner_id_match else None,
        media_id=media_id_match.group(1) if media_id_match else None,
        likes=parsed_description["likes"],
        comments=parsed_description["comments"],
        posted_at_text=parsed_description["posted_at_text"],
        caption=parsed_description["caption"],
        description=description,
        og_title=meta.get("og:title"),
        og_description=meta.get("og:description"),
        og_image=meta.get("og:image"),
    )


def write_json(records: list[PublicPostRecord], output_path: Path) -> None:
    output_path.write_text(
        json.dumps([asdict(record) for record in records], ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def write_csv(records: list[PublicPostRecord], output_path: Path) -> None:
    rows = [asdict(record) for record in records]
    headers = list(rows[0].keys()) if rows else [field.name for field in PublicPostRecord.__dataclass_fields__.values()]

    with output_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=headers)
        writer.writeheader()
        writer.writerows(rows)


def main() -> int:
    load_dotenv()
    args = parse_args()
    output_dir = Path(args.output_dir) / args.username
    output_dir.mkdir(parents=True, exist_ok=True)
    links_path = output_dir / "post_links.json"

    profile_url = f"https://www.instagram.com/{args.username}/"
    try:
        try:
            links = run_playwright(profile_url, args.limit)
        except Exception:
            if links_path.exists():
                links = json.loads(links_path.read_text(encoding="utf-8"))
            else:
                raise
        records = [parse_post_record(link, fetch_html(link)) for link in links]
    except Exception as exc:
        print(f"取得に失敗しました: {exc}", file=sys.stderr)
        return 1

    json_path = output_dir / "public_posts.json"
    csv_path = output_dir / "public_posts.csv"

    links_path.write_text(json.dumps(links, ensure_ascii=False, indent=2), encoding="utf-8")
    write_json(records, json_path)
    write_csv(records, csv_path)

    print(f"posts: {len(records)}")
    print(f"links: {links_path}")
    print(f"json: {json_path}")
    print(f"csv: {csv_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
