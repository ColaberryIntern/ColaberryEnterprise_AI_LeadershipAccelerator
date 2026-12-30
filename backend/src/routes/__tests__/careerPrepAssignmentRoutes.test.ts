/**
 * Career Prep job simulations, Release 1: the assignment routes through the REAL router and gates (requireParticipant,
 * requireCareerPrep) with the assignment service mocked. The service's SQL is covered in services/careerPrep/__tests__.
 */
jest.mock('../../middlewares/authFailureLog', () => ({ logAuthFailure: jest.fn(), describeCaller: () => ({ forwarded_for: null, user_agent: null }) }));
const mockEnabled = jest.fn();
jest.mock('../../services/careerPrep/careerPrepFlag', () => ({ careerPrepEnabled: (...a: unknown[]) => mockEnabled(...a) }));
jest.mock('../../services/campus/campusPilot', () => ({ campusOnFor: () => true }));
const mockSvc = { available: jest.fn(), one: jest.fn(), get: jest.fn(), start: jest.fn(), checks: jest.fn() };
jest.mock('../../services/careerPrep/assignments', () => {
  const actual = jest.requireActual('../../services/careerPrep/assignments');
  return {
    AssignmentNotFoundError: actual.AssignmentNotFoundError,
    buildView: actual.buildView,
    availableSimulations: (...a: unknown[]) => mockSvc.available(...a),
    availableSimulation: (...a: unknown[]) => mockSvc.one(...a),
    getAssignment: (...a: unknown[]) => mockSvc.get(...a),
    startAssignment: (...a: unknown[]) => mockSvc.start(...a),
    setSelfChecks: (...a: unknown[]) => mockSvc.checks(...a),
  };
});

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import router from '../careerPrepAssignmentRoutes';
import { AssignmentNotFoundError, buildView } from '../../services/careerPrep/assignments';
import { simulationById } from '../../services/careerPrep/simulations/catalog';

const ANN = '11111111-0000-4000-8000-000000000001';
const token = (sub = ANN) => `Bearer ${jwt.sign({ sub, cohort_id: 'coh-1', role: 'participant' }, env.jwtSecret)}`;
const SIM = simulationById('fde-returns-assistant')!;
const VIEW = buildView(SIM, { session_id: 's1', self_checks: [1], started_at: '2026-12-30T10:00:00Z', completed_at: null }, new Set([0]));
const app = express().use(express.json()).use(router);
const BASE = '/api/portal/career-prep/assignments';

beforeEach(() => {
  mockEnabled.mockReset().mockResolvedValue(true);
  Object.values(mockSvc).forEach((m) => m.mockReset());
  mockSvc.available.mockResolvedValue([SIM]);
  mockSvc.one.mockResolvedValue(SIM);
  mockSvc.get.mockResolvedValue(VIEW);
  mockSvc.start.mockResolvedValue(VIEW);
  mockSvc.checks.mockResolvedValue(VIEW);
});

describe('gates', () => {
  it('401 without a session, 404 when Career Prep is off, on every route', async () => {
    expect((await request(app).get(BASE)).status).toBe(401);
    mockEnabled.mockResolvedValue(false);
    expect((await request(app).get(BASE).set('Authorization', token())).status).toBe(404);
    expect((await request(app).post(`${BASE}/fde-returns-assistant/start`).set('Authorization', token())).status).toBe(404);
    expect((await request(app).put(`${BASE}/fde-returns-assistant/checks`).set('Authorization', token()).send({ checked: [] })).status).toBe(404);
    expect(mockSvc.start).not.toHaveBeenCalled();
  });
});

describe('GET assignments', () => {
  it('lists the caller\'s own assignments, the enrollment taken from the token', async () => {
    const r = await request(app).get(BASE).set('Authorization', token());
    expect(r.status).toBe(200);
    expect(r.body.assignments[0]).toMatchObject({ id: 'fde-returns-assistant', answered: 1, total: 10, sessionId: 's1' });
    expect(r.body.assignments[0].questions[1].goodAnswer).toBeNull();
    expect(mockSvc.available).toHaveBeenCalledWith(ANN);
  });
  it('an empty list when no simulation fits the student', async () => {
    mockSvc.available.mockResolvedValue([]);
    expect((await request(app).get(BASE).set('Authorization', token())).body).toEqual({ assignments: [] });
  });
  it('rejects query parameters (400) and turns a database error into a plain 500', async () => {
    expect((await request(app).get(`${BASE}?enrollmentId=x`).set('Authorization', token())).status).toBe(400);
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSvc.available.mockRejectedValue(new Error('db down'));
    const r = await request(app).get(BASE).set('Authorization', token());
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('db down');
    err.mockRestore();
  });
});

describe('POST start', () => {
  it('starts the assignment for the caller', async () => {
    const r = await request(app).post(`${BASE}/fde-returns-assistant/start`).set('Authorization', token());
    expect(r.status).toBe(200);
    expect(r.body.assignment.sessionId).toBe('s1');
    expect(mockSvc.one).toHaveBeenCalledWith(ANN, 'fde-returns-assistant');
    expect(mockSvc.start).toHaveBeenCalledWith(ANN, SIM);
  });
  it('404 for a simulation the student may not open, and for a malformed id', async () => {
    mockSvc.one.mockRejectedValue(new AssignmentNotFoundError());
    expect((await request(app).post(`${BASE}/fde-returns-assistant/start`).set('Authorization', token())).status).toBe(404);
    expect((await request(app).post(`${BASE}/BAD_ID!/start`).set('Authorization', token())).status).toBe(404);
    expect(mockSvc.start).not.toHaveBeenCalled();
  });
});

describe('PUT checks', () => {
  it('saves the ticked items', async () => {
    const r = await request(app).put(`${BASE}/fde-returns-assistant/checks`).set('Authorization', token()).send({ checked: [0, 1] });
    expect(r.status).toBe(200);
    expect(mockSvc.checks).toHaveBeenCalledWith(ANN, SIM, [0, 1]);
  });
  it('400 for a malformed body, including extra fields and out-of-range indexes', async () => {
    for (const body of [{}, { checked: 'all' }, { checked: [0], enrollmentId: 'x' }, { checked: [99] }, { checked: [-1] }]) {
      expect((await request(app).put(`${BASE}/fde-returns-assistant/checks`).set('Authorization', token()).send(body)).status).toBe(400);
    }
    expect(mockSvc.checks).not.toHaveBeenCalled();
  });
  it('404 before the assignment is started', async () => {
    mockSvc.checks.mockRejectedValue(new AssignmentNotFoundError());
    expect((await request(app).put(`${BASE}/fde-returns-assistant/checks`).set('Authorization', token()).send({ checked: [0] })).status).toBe(404);
  });
});
