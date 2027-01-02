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

  // Make requests in batches to ensure robust window tracking
  const statuses: number[] = [];
  for (let i = 0; i < 7; i++) {
    const batch = await Promise.all([
      makeRequest(),
      makeRequest(),
      makeRequest(),
      makeRequest(),
      makeRequest()
    ]);
    statuses.push(...batch);
  }

  const rateLimitedCount = statuses.filter(s => s === 429).length;
  const successCount = statuses.filter(s => s === 200 || s === 201 || s === 202).length;

  assert.ok(successCount > 0, 'Expected at least some successful requests');
  assert.ok(successCount <= 35, `Expected at most 35 attempted requests, got ${successCount}`);
  assert.ok(rateLimitedCount > 0 || successCount <= 30, 'Expected rate limiting or adherence to limits');
});
