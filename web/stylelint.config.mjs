// Base rules synced from Hyd3-14/lint-configs stylelint/base.json (e879926)
export default {
  extends: ["stylelint-config-recommended"],
  plugins: ["stylelint-value-no-unknown-custom-properties"],
  rules: {
    // 1. 構造・保守性
    "declaration-no-important": true,
    "max-nesting-depth": 3,
    "declaration-block-no-duplicate-properties": true,
    "no-descending-specificity": null,

    // 2. 色リテラル禁止（check-design-css の find_color_literals から移管）
    "color-no-hex": true,
    "color-named": "never",
    "function-disallowed-list": [
      "rgb",
      "rgba",
      "hsl",
      "hsla",
      "oklch",
      "oklab",
      "lab",
      "lch",
      "color",
    ],

    // 3. 未定義カスタムプロパティ禁止（JS/PDF.js 動的変数は customProperties で明示）
    "csstools/value-no-unknown-custom-properties": [
      true,
      {
        importFrom: [
          "src/styles/tokens.css",
          {
            customProperties: {
              "--editor-font-size": "13px",
              "--editor-grow": "1",
              "--preview-grow": "1",
              "--tree-width": "220px",
              "--review-width": "300px",
              "--font-height": "0",
              "--rotate": "0deg",
              "--scale-x": "1",
              "--total-scale-factor": "1",
              "--text-scale-factor": "1",
              "--scale-round-x": "1px",
              "--scale-round-y": "1px",
              "--min-font-size": "1px",
            },
          },
        ],
      },
    ],
  },
  overrides: [
    {
      files: ["src/styles/tokens.css"],
      rules: {
        "color-no-hex": null,
        "color-named": null,
        "function-disallowed-list": null,
      },
    },
    {
      files: ["src/eliss-mono.css"],
      rules: {
        "csstools/value-no-unknown-custom-properties": null,
      },
    },
  ],
};
