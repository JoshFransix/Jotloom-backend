module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { project: 'tsconfig.json', tsconfigRootDir: __dirname },
  extends: [
    'plugin:@typescript-eslint/recommended-type-checked',
    'plugin:prettier/recommended',
  ],
  env: { node: true, jest: true },
  ignorePatterns: ['.eslintrc.js', 'dist'],
  overrides: [
    {
      files: ['test/**', '**/*.spec.ts'],
      extends: ['plugin:@typescript-eslint/disable-type-checked'],
    },
  ],
};
