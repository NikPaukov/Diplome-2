import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../lib/http';
import { unsubscribe } from './service';

export const router = Router();

// POST only: mail scanners prefetch the GET link in a mail, which lands on the web page with a confirm button.
router.post('/unsubscribe', async (req, res) => {
  await unsubscribe(validate(z.object({ token: z.string().min(1).max(2000) }).strict(), req.body).token);
  res.status(204).end();
});
