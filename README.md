# 大会ボード

モルックサークルの大会ごとに「誰が出るか」「どのチームが確定したか」「誰がチームを探しているか」を一画面で見るためのWebアプリです。Googleスプレッドシート＋Apps Script で動きます。

## しくみ

- 画面は GitHub Pages（`https://yuichi2468.github.io/taikai-board/`）から開きます。データの読み書きは Apps Script（`doPost`）が受け持ちます。Apps Script のURLから開く従来の画面もそのまま使えます。

- `main` ブランチに変更が入ると、GitHub Actions がテストを通したうえで Apps Script にアップロードし、公開中のWebアプリを新しい版に更新します。URLは変わりません。
- データはスプレッドシート（メンバー・大会・参加意思・チーム・所属・成績・招待・操作記録の8シート）にあります。

## ファイル

| 場所 | 中身 |
| --- | --- |
| `gas/Code.gs` | スプレッドシートの読み書き、Webアプリの入口、メニュー |
| `gas/Logic.gs` | 処理ルール（参加意思、チーム、確定など）。サーバーと画面の両方で使う |
| `gas/Index.html` | 画面 |
| `gas/LogicJs.html` | 自動生成（`tools/build.py`）。画面側で処理ルールを使うためのもの。編集しない |
| `shared/MemoryDb.js` | 画面側・テスト・デモ用の手元データ |
| `tests/test.js` | 処理ルールのテスト（`node tests/test.js`） |
| `tools/build.py` | `gas/LogicJs.html`、Pages 用 `site/index.html`、デモ版 `demo/index.html` を作る |

## 最初に一度だけ：認証情報の登録

GitHub Actions が Apps Script に反映するには、clasp のログイン情報を GitHub の「シークレット」に登録します。

1. clasp でログイン済みのPCで、`C:\Users\<ユーザー名>\.clasprc.json` をメモ帳で開き、中身をすべてコピーする（人に見せたり送ったりしない）
2. GitHub のこのリポジトリで Settings → Secrets and variables → Actions → New repository secret
3. Name に `CLASPRC_JSON`、Secret にコピーした中身を貼って Add secret
4. Actions タブの「Apps Script に反映」→ Run workflow で動作を確かめる

## 手元で確かめる

```
node tests/test.js
python3 tools/build.py   # demo/index.html をブラウザで開くとデモ版が動く
```
