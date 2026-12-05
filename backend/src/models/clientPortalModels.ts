/**
 * Enterprise Client Portal Sequelize models (EP1.1), generated from the same specs as the boot DDL
 * (db/clientPortalTableSpecs.ts), so a model attribute always equals a database column.
 *
 * Defaults (UUIDs, timestamps, booleans, statuses) live in the database, so attributes carry no
 * client-side defaultValue. Re-exported from models/index.ts like voiceStudioModels.ts.
 *
 * Client-facing code must NOT query these models directly: it goes through
 * services/clientPortal/clientPortalReads.ts, which applies the wall (client_visible + org_id).
 */
import { Model, ModelStatic } from 'sequelize';
import { sequelize } from '../config/database';
import { CLIENT_PORTAL_TABLE_SPECS, TableSpec } from '../db/clientPortalTableSpecs';

function defineClientPortalModel(spec: TableSpec): ModelStatic<Model> {
  class ClientPortalModel extends Model {}
  const primary = spec.columns.find((col) => /PRIMARY KEY/.test(col.sql))?.name;
  const attributes = Object.fromEntries(spec.columns.map((col) => [col.name, {
    type: col.type as never, // a Sequelize DataType from the spec; typed loosely there to keep the spec readable
    allowNull: col.allowNull,
    primaryKey: col.name === primary,
  }]));
  ClientPortalModel.init(attributes, { sequelize, modelName: spec.model, tableName: spec.table, timestamps: false });
  return ClientPortalModel;
}

const built = Object.fromEntries(CLIENT_PORTAL_TABLE_SPECS.map((s) => [s.model, defineClientPortalModel(s)])) as Record<string, ModelStatic<Model>>;

export const ClientPortal = built.ClientPortal;
export const ClientMilestone = built.ClientMilestone;
export const ClientRequest = built.ClientRequest;
export const ClientFile = built.ClientFile;
export const ClientMeeting = built.ClientMeeting;
export const ClientTeamMember = built.ClientTeamMember;
export const ClientMember = built.ClientMember;
export const ClientAccessRequest = built.ClientAccessRequest;
export const ClientQuestionnaire = built.ClientQuestionnaire;
export const ClientQuestionSection = built.ClientQuestionSection;
export const ClientAnswer = built.ClientAnswer;
export const ClientProposal = built.ClientProposal;
export const ClientProposalComment = built.ClientProposalComment;
export const ClientProposalAcceptance = built.ClientProposalAcceptance;
/** STAFF ONLY: never import this from a client-facing service (clientPortalWall.test.ts enforces it). */
export const ClientProposalNote = built.ClientProposalNote;
export const ClientDecision = built.ClientDecision;
export const ClientIssue = built.ClientIssue;
export const ClientIssueNote = built.ClientIssueNote;
export const ClientContract = built.ClientContract;
export const ClientInvoice = built.ClientInvoice;
export const ClientTraining = built.ClientTraining;
export const ClientTrainingInvite = built.ClientTrainingInvite;
export const ClientTeamBuild = built.ClientTeamBuild;

/** Every client portal model by name (used by tests and cleanup scripts). */
export const CLIENT_PORTAL_MODELS: Readonly<Record<string, ModelStatic<Model>>> = built;
