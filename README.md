# insta-loader

Instagram プロフィールの投稿メタデータを `JSON` と `CSV` に書き出します。

## セットアップ

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
npm install
cp .env.example .env
```

## 使い方

### `.env`

```bash
INSTAGRAM_ID=instagram_id
INSTAGRAM_LIMIT=12
INSTAGRAM_OUTPUT_DIR=output
```

### 公開プロフィールを取る

Instagram が `instaloader` / `yt-dlp` を弾くことがあるので、公開プロフィール向けには `Playwright + ページ meta 情報` の経路を用意しています。

```bash
python3 fetch_instagram_public_posts.py
```

出力先:

- `output/<username>/post_links.json`
- `output/<username>/public_posts.json`
- `output/<username>/public_posts.csv`

### instaloader を使う

公開プロフィールを未ログインで取得する場合:

```bash
python3 fetch_instagram_posts.py your_target_account
```

件数を絞る場合:

```bash
python3 fetch_instagram_posts.py your_target_account --limit 10
```

Instagram 側の制限で未ログイン取得が失敗する場合は、事前に作った `instaloader` のセッションを使えます。

```bash
python3 fetch_instagram_posts.py your_target_account \
  --login-user YOUR_INSTAGRAM_USERNAME \
  --session-file /path/to/session-YOUR_INSTAGRAM_USERNAME
```

出力先:

- `output/<username>/posts.json`
- `output/<username>/posts.csv`
