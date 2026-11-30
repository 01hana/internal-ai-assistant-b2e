/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  moduleNameMapper: {
    '^@internal-ai-assistant/connector-runtime-contract$': '<rootDir>/../../packages/connector-runtime-contract/dist/index.js',
    '^@internal-ai-assistant/connector-sdk$': '<rootDir>/src/sdk/index.ts',
    '^@internal-ai-assistant/connector-sdk/testing$': '<rootDir>/src/sdk/testing.ts'
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }]
  }
};
