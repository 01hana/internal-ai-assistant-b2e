import type { Config } from 'jest';

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/test/support/jest-env.setup.ts'],
  testMatch: ['<rootDir>/test/**/*.spec.ts', '<rootDir>/src/**/*.spec.ts', '<rootDir>/customers/*/test/**/*.spec.ts'],
  moduleNameMapper: {
    '^@internal-ai-assistant/connector-sdk$': '<rootDir>/apps/customer-connector-runtime/src/sdk/index.ts',
    '^@internal-ai-assistant/connector-sdk/testing$': '<rootDir>/apps/customer-connector-runtime/src/sdk/testing.ts',
    '^@nestjs/(common|core|platform-express)$': '<rootDir>/node_modules/@nestjs/$1',
    '^@nestjs/(common|core|platform-express)/(.*)$': '<rootDir>/node_modules/@nestjs/$1/$2'
  },
  transform: {
    '^.+\\.(t|j)s$': ['ts-jest', { tsconfig: 'tsconfig.spec.json' }]
  },
  collectCoverageFrom: ['src/**/*.(t|j)s'],
  coverageDirectory: 'coverage'
};

export default config;
