export default [
  {
    files: ['**/*.mjs'],
    rules: {
      'no-constant-condition': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-unused-vars': ['error', { args: 'after-used' }],
    },
  },
];
