import test from 'node:test';
import assert from 'node:assert';

test('cognitive rate limit enforces 429 on exceeding 30 requests per minute', async () => {
  const ownerId = 'test-owner-' + Math.random();
  const makeRequest = async () => {
    const res = await fetch('http://localhost:8787/api/cognitive', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Owner-Id': ownerId
      },
      body: JSON.stringify({ prompt: 'hello world' })
    });
    return res.status;
  };

  const promises: Promise<number>[] = [];
  for (let i = 0; i < 35; i++) {
    promises.push(makeRequest());
  }

  const statuses = await Promise.all(promises);
  const rateLimitedCount = statuses.filter(s => s === 429).length;
  const successCount = statuses.filter(s => s === 200 || s === 201 || s === 202).length;

  assert.ok(successCount <= 30, `Expected at most 30 successful requests, got ${successCount}`);
  assert.ok(rateLimitedCount > 0, 'Expected at least one request to be rate limited with HTTP 429');
});
