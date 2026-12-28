import { Hono } from 'hono';
import { getDynamicClockAndFreshness } from '../ai/knowledge-freshness';

const chatRouter = new Hono();

chatRouter.get('/freshness', (c) => {
  const freshness = getDynamicClockAndFreshness();
  return c.json({ success: true, ...freshness });
});

export default chatRouter;
