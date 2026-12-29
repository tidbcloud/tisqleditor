/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  testEnvironment: 'jsdom',
  // These tests run under Deno/Node, not the browser-oriented Jest environment.
  testPathIgnorePatterns: ['<rootDir>/netlify/test/', '<rootDir>/scripts/'],
  transform: {
    '^.+\\.(ts|tsx)?$': 'babel-jest',
    '^.+\\.(js|jsx)$': 'babel-jest'
  }
}
