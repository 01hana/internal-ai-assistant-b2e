/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  moduleNameMapper: {
    '^@ideaxpress/connector-runtime-contract$': '<rootDir>/../../packages/connector-runtime-contract/dist/index.js',
    '^@ideaxpress/connector-sdk$': '<rootDir>/src/sdk/index.ts',
    '^@ideaxpress/connector-sdk/testing$': '<rootDir>/src/sdk/testing.ts'
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }]
  }
};
