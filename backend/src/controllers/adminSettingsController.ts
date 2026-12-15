import { Request, Response, NextFunction } from 'express';
import { getAllSettings, setMultipleSettings } from '../services/settingsService';
import { listEvents, getEventTypes } from '../services/ledgerService';
import { compileDigestData } from '../services/digestService';
import { sendDigestEmail } from '../services/emailService';

/** Same value as launchSafety's KILL_SWITCH_KEY; a test pins that they agree. Not imported, so a
 *  partial launchSafety mock in any test can never turn this guard into a no-op. */
export const KILL_SWITCH_SETTING_KEY = 'system_kill_switch';

export async function handleGetSettings(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const settings = await getAllSettings();
    res.json({ settings });
  } catch (error) {
    next(error);
  }
}

export async function handleUpdateSettings(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const adminId = req.admin?.sub || undefined;
    const updates = req.body;

    if (!updates || typeof updates !== 'object' || Object.keys(updates).length === 0) {
      res.status(400).json({ error: 'No settings provided' });
      return;
    }

    // Stop guard rule 8 (plan D16): only the kill-switch route may change the switch.
    // Writing it here would skip the full-admin check and the activation/deactivation
    // record. Refused before any key is written, so a mixed request changes nothing.
    if (Object.prototype.hasOwnProperty.call(updates, KILL_SWITCH_SETTING_KEY)) {
      res.status(400).json({ error: `${KILL_SWITCH_SETTING_KEY} can only be changed at POST /api/admin/system/kill-switch` });
      return;
    }

    await setMultipleSettings(updates, adminId);
    const settings = await getAllSettings();
    res.json({ settings });
  } catch (error) {
    next(error);
  }
}

export async function handleListEvents(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { eventType, entityType, actor, from, to, page, limit } = req.query;
    const result = await listEvents({
      eventType: eventType as string,
      entityType: entityType as string,
      actor: actor as string,
      from: from as string,
      to: to as string,
      page: page ? parseInt(page as string, 10) : undefined,
      limit: limit ? parseInt(limit as string, 10) : undefined,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleGetEventTypes(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const types = await getEventTypes();
    res.json({ types });
  } catch (error) {
    next(error);
  }
}

export async function handleSendTestDigest(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await compileDigestData('daily');
    await sendDigestEmail(data);
    res.json({ message: 'Test digest sent successfully' });
  } catch (error) {
    next(error);
  }
}
