import { UpdateMeBody } from '@stezhka/shared';
import { Router } from 'express';
import { validate } from '../../lib/http';
import { requireAuth } from './middleware';
import { toUserDto, updateMe } from './service';

export const router = Router();

router.get('/users/me', requireAuth, (req, res) => {
  res.json(toUserDto(req.user!));
});

router.patch('/users/me', requireAuth, async (req, res) => {
  res.json(toUserDto(await updateMe(req.user!, validate(UpdateMeBody, req.body))));
});
