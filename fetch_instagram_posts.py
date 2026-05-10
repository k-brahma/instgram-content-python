#!/usr/bin/env python3
import argparse
import csv
import json
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import instaloader


@dataclass
class PostRecord:
    shortcode: str
    post_url: str
    date_utc: str
    owner_username: str
    typename: str
    is_video: bool
    likes: int
    comments: int
    caption: str | None
    hashtags: list[str]
    mentions: list[str]
    tagged_users: list[str]
    location: str | None
    media_url: str | None
    video_view_count: int | None
    video_duration: float | None


def build_loader() -> instaloader.Instaloader:
    return instaloader.Instaloader(
        download_pictures=False,
        download_videos=False,
        download_video_thumbnails=False,
        download_geotags=False,
        download_comments=False,
        save_metadata=False,
        compress_json=False,
        quiet=False,
    )


def load_session(loader: instaloader.Instaloader, login_user: str, session_file: str | None) -> None:
    if session_file:
        loader.load_session_from_file(login_user, filename=session_file)


def post_to_record(post: instaloader.Post) -> PostRecord:
    location_name = post.location.name if post.location else None
    media_url: str | None = None
    try:
        media_url = post.video_url if post.is_video else post.url
    except Exception:
        media_url = None

    return PostRecord(
        shortcode=post.shortcode,
        post_url=f"https://www.instagram.com/p/{post.shortcode}/",
        date_utc=post.date_utc.isoformat(),
        owner_username=post.owner_username,
        typename=post.typename,
        is_video=post.is_video,
        likes=post.likes,
        comments=post.comments,
        caption=post.caption,
        hashtags=post.caption_hashtags,
        mentions=post.caption_mentions,
        tagged_users=post.tagged_users,
        location=location_name,
        media_url=media_url,
        video_view_count=post.video_view_count,
        video_duration=post.video_duration,
    )


def write_json(records: list[PostRecord], output_path: Path) -> None:
    output_path.write_text(
        json.dumps([asdict(record) for record in records], ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def write_csv(records: list[PostRecord], output_path: Path) -> None:
    rows: list[dict[str, Any]] = []
    for record in records:
        row = asdict(record)
        row["hashtags"] = ",".join(record.hashtags)
        row["mentions"] = ",".join(record.mentions)
        row["tagged_users"] = ",".join(record.tagged_users)
        rows.append(row)

    if not rows:
        headers = [field.name for field in PostRecord.__dataclass_fields__.values()]
    else:
        headers = list(rows[0].keys())

    with output_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=headers)
        writer.writeheader()
        writer.writerows(rows)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Export Instagram post metadata with instaloader.")
    parser.add_argument("username", help="Instagram profile username, without @")
    parser.add_argument("--limit", type=int, default=None, help="Maximum number of posts to export")
    parser.add_argument(
        "--output-dir",
        default="output",
        help="Directory where JSON/CSV files will be written",
    )
    parser.add_argument(
        "--login-user",
        default=None,
        help="Instagram username for an existing session file",
    )
    parser.add_argument(
        "--session-file",
        default=None,
        help="Path to an instaloader session file created beforehand",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    output_dir = Path(args.output_dir) / args.username
    output_dir.mkdir(parents=True, exist_ok=True)

    loader = build_loader()
    try:
        if args.session_file and not args.login_user:
            raise ValueError("--session-file を使う場合は --login-user も必要です。")
        if args.login_user:
            load_session(loader, args.login_user, args.session_file)

        profile = instaloader.Profile.from_username(loader.context, args.username)
        records: list[PostRecord] = []
        for index, post in enumerate(profile.get_posts(), start=1):
            records.append(post_to_record(post))
            if args.limit is not None and index >= args.limit:
                break
    except Exception as exc:
        print(f"取得に失敗しました: {exc}", file=sys.stderr)
        return 1

    json_path = output_dir / "posts.json"
    csv_path = output_dir / "posts.csv"
    write_json(records, json_path)
    write_csv(records, csv_path)

    print(f"posts: {len(records)}")
    print(f"json: {json_path}")
    print(f"csv: {csv_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
