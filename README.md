# 大会ボード（Google Apps Script Webアプリ）

参加意思・チーム作りを管理する大会ボード。データは Google スプレッドシートに保存されます。

- `コード.js` … Webアプリの入口（doGet / api）
- `Logic.js` … 処理ルール（大会・参加意思・チーム）
- `Index.html` … 画面
- `LogicJs.html` … Logic.js を画面側でも使うためのコピー（Logic.js を直したら作り直す）

## 反映のしかた

```
clasp push --force
clasp update-deployment AKfycbyYdo6THUcp795F0--dX6oAVHrJjG67JBw9qnjvX40RuCED_tSvIXK1ha3E5AsIRTmR4g --description "説明"
```

公開中のデプロイIDをそのまま更新するので、WebアプリのURLは変わりません。
