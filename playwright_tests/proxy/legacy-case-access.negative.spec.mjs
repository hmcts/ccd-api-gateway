import { expect, test } from '../fixtures.mjs';

const route = '/data/caseworkers/target-user/jurisdiction/TEST/case-types/TestCase/cases/123/users';

const encodedLegacyCaseAccessRoutes = [
  route.replace('/caseworkers/', '/caseworker%73/'),
  route.replace('/jurisdiction/', '/jurisdiction%73/'),
  route.replace('/case-types/', '/case%2Dtypes/'),
  route.replace('/cases/', '/case%73/'),
  route.replace('/users', '/user%73'),
  route.replace('/data/', '/data%2F'),
  route.replace('/caseworkers/', '/caseworkers%2F'),
  route.slice('/data'.length)
];
encodedLegacyCaseAccessRoutes.push(...encodedLegacyCaseAccessRoutes
  .filter(path => path.startsWith('/data/'))
  .map(path => path.replace('/data', '')));

test.describe('Legacy case access route blocking through ingress @functional', () => {
  for (const path of encodedLegacyCaseAccessRoutes) {
    test(`encoded legacy route ${path} is rejected`, async ({ playwright }) => {
      const request = await playwright.request.newContext({
        baseURL: process.env.TEST_URL,
        ignoreHTTPSErrors: process.env.PLAYWRIGHT_IGNORE_HTTPS_ERRORS === 'true'
      });

      try {
        for (const method of ['get', 'post', 'delete']) {
          const response = await request[method](path);
          expect(response.status(), `${method.toUpperCase()} ${path}`).toBe(404);
        }
      } finally {
        await request.dispose();
      }
    });
  }
});
