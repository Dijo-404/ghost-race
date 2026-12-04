import root from '../../eslint.config.mjs'

export default [
  ...root,
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { args: 'none' }],
    },
  },
]
