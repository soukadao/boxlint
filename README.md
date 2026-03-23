# boxlint

> **This is an experimental repository.**

Webページのレイアウト構造を数値化してJSON出力するCLIツール。
デザインのずれ（アライメント不整合）やはみ出し（オーバーフロー）を値ベースで検知することを目的としています。

## Usage

```sh
npx tsx src/index.ts <url> [options]
```

### Options

| Option | Short | Description |
|---|---|---|
| `--viewport <width,height>` | `-V` | Viewport size (default: maximized) |
| `--filter <key=value>` | `-f` | Filter elements |
| `--check` | `-c` | Run diagnostics (overflow and alignment checks) |
| `--visual` | | Open browser and highlight diagnostic elements with outlines |
| `--threshold <px>` | `-t` | Alignment threshold in px (default: `2`) |
| `--browser <engine>` | `-b` | Browser engine: `chromium`, `firefox`, `webkit` (default: `chromium`) |
| `--help` | `-h` | Display help |
| `--version` | `-v` | Display version |

### Filter keys

- `tag` - タグ名 (e.g. `tag=div`)
- `id` - ID属性 (e.g. `id=main`)
- `classes` - クラス名 (e.g. `classes=container`)
- `depth` - ネスト深度 (e.g. `depth=1`)

### Examples

```sh
# 基本（viewport未指定時はウィンドウ最大化）
npx tsx src/index.ts https://example.com

# viewport指定
npx tsx src/index.ts https://example.com -V 1920,1080

# div要素のみ取得
npx tsx src/index.ts https://example.com -f tag=div

# depth=1の要素のみ取得
npx tsx src/index.ts https://example.com -f depth=1

# デザインチェック（オーバーフロー・アライメント検知）
npx tsx src/index.ts https://example.com --check

# アライメント閾値を5pxに変更
npx tsx src/index.ts https://example.com --check -t 5

# ブラウザで問題箇所を視覚的に確認（赤=error, 黄=warning）
npx tsx src/index.ts https://example.com --visual

# Firefoxで実行
npx tsx src/index.ts https://example.com -b firefox
```

## Output

```json
{
  "viewport": {
    "width": 1280,
    "height": 720
  },
  "elements": [
    {
      "tag": "div",
      "id": "",
      "classes": ["container"],
      "location": {
        "x": 1000,
        "y": 1000
      },
      "size": {
        "width": 100,
        "height": 100
      },
      "margin": {
        "top": 10,
        "right": 0,
        "bottom": 10,
        "left": 0
      },
      "padding": {
        "top": 10,
        "right": 10,
        "bottom": 10,
        "left": 10
      },
      "depth": 1,
      "parent_index": 0
    }
  ],
  "diagnostics": [
    {
      "type": "overflow",
      "severity": "error",
      "element_index": 2,
      "element": {
        "tag": "span",
        "id": "",
        "classes": [],
        "location": { "x": 110, "y": 200 },
        "size": { "width": 50, "height": 18 }
      },
      "message": "[2] <span> overflows parent [1] <div> (right by 10px)"
    },
    {
      "type": "alignment",
      "severity": "warning",
      "element_index": 5,
      "element": {
        "tag": "button",
        "id": "",
        "classes": ["btn"],
        "location": { "x": 102, "y": 400 },
        "size": { "width": 80, "height": 32 }
      },
      "message": "[5] <button> left edge (102px) is 2px off from 3 siblings (100px)"
    }
  ]
}
```

### Diagnostics

`--check` を指定すると `diagnostics` 配列が出力に追加されます。

| type | 検知内容 |
|---|---|
| `overflow` | 子要素が親要素の領域をはみ出している |
| `alignment` | 兄弟要素間で辺の位置がずれている（閾値内の多数派から外れた要素を検出） |

各 diagnostic には `element` フィールドが含まれ、対象要素の `tag`, `id`, `classes`, `location`, `size` を直接確認できます。

### Visual mode

`--visual` を指定するとブラウザが開き、問題のある要素にoutlineが表示されます。

| severity | outline |
|---|---|
| `error` | 赤 (`red`) |
| `warning` | 黄 (`yellow`) |

要素にマウスホバーすると、title属性で診断メッセージを確認できます。ブラウザを閉じるとプロセスが終了します。
