const path = require('path')

module.exports = {
  overrides: [
    {
      files: ['src/index.ts', 'src/scene/**/*.ts', 'src/scene/**/*.tsx'],
      parserOptions: {
        project: [path.resolve(__dirname, 'tsconfig.scene.json')],
      },
      // tsc emits these modules directly. Paths to private scene files must
      // remain relative so consumers can load them through package exports.
      rules: {'no-relative-imports': 'off'},
    },
    {
      files: ['scripts/**/*.ts'],
      parserOptions: {
        project: [path.resolve(__dirname, 'scripts/tsconfig.json')],
      },
      rules: {'no-relative-imports': 'off'},
    },
  ],
  rules: {
    'no-relative-imports': [
      'warn',
      {
        aliases: [
          {
            name: '@dreamerbird/core',
            path: path.resolve(__dirname, '../core/src'),
          },
          {
            name: '@dreamerbird/workbench',
            path: path.resolve(__dirname, './src'),
          },
        ],
      },
    ],
  },
}
