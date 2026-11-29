/** Jest config for the download lifecycle tests. */
module.exports = {
  preset: 'react-native',
  testMatch: ['<rootDir>/src/**/__tests__/**/*.test.ts?(x)'],
  transformIgnorePatterns: [
    'node_modules/(?!(react-native|@react-native|@kesha-antonov|react-native-blob-util)/)',
  ],
};
