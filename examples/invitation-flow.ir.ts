/**
 * Hand-authored lowering of invitation-flow.sg + invitation-types.sg.
 * This is the expected output for the future parser, not a parser implementation.
 */
import type { ArchitectureModel, Entity, Relationship } from "../src/ir.js";

function entity(id: string, kind: Entity["kind"], name: string, details: Partial<Omit<Entity, "id" | "kind" | "name">> = {}): Entity {
  return { id, kind, name, inputs: [], outputs: [], decisions: [], contracts: [], ...details };
}

function contains(from: string, to: string): Relationship {
  return { id: `contains:${to}`, kind: "contains", from, to };
}

export const invitationModel: ArchitectureModel = {
  schemaVersion: "0",
  entities: [
    entity("email-provider", "external", "EmailProvider", {
      documentation: "Delivers transactional email outside the application boundary.",
    }),
    entity("invitations", "module", "Invitations", {
      source: { path: "src/invitations", symbol: [] },
    }),
    entity("invitation-service", "class", "InvitationService", {
      source: { path: "src/invitations", symbol: ["InvitationService"] },
      documentation: "Coordinates invitation creation and acceptance.\nInvitations are kept separate from trip membership because an invitation\ncan exist before the invitee becomes a member.",
    }),
    entity("create-invitation", "method", "create", {
      location: {
        file: "examples/invitation-flow.sg",
        start: { line: 18, column: 5, offset: 517 },
        end: { line: 35, column: 6, offset: 1145 },
      },
      source: { path: "src/invitations", symbol: ["InvitationService", "create"] },
      inputs: [
        { id: "create-trip-id", name: "tripId", type: { kind: "entity", entity: "trip-id" } },
        { id: "create-email", name: "email", type: { kind: "entity", entity: "email" } },
      ],
      outputs: [
        { id: "created-invitation", type: { kind: "entity", entity: "invitation" } },
      ],
      decisions: [{
        id: "hash-tokens",
        title: "Store invitation tokens hashed",
        because: "A database leak must not expose redeemable invitation tokens.",
      }],
      contracts: [{
        id: "stored-token-hashed",
        kind: "postcondition",
        statement: "Stored invitation tokens are hashed.",
        verification: { kind: "test", language: "invitation-checks/v0", expression: "stored_token_is_hashed" },
      }],
    }),
    entity("invitation-repository", "class", "InvitationRepository"),
    entity("mail-service", "class", "MailService"),
    entity("mail-send-invitation", "method", "sendInvitation"),
    entity("trip-id", "type", "TripId"),
    entity("email", "type", "Email"),
    entity("invitation", "type", "Invitation"),
  ],
  relationships: [
    contains("invitations", "invitation-service"),
    contains("invitation-service", "create-invitation"),
    contains("invitations", "invitation-repository"),
    contains("invitations", "mail-service"),
    contains("mail-service", "mail-send-invitation"),
    { id: "store-invitation", kind: "writes", from: "create-invitation", to: "invitation-repository" },
    { id: "send-invitation", kind: "calls", from: "create-invitation", to: "mail-send-invitation" },
    { id: "email-provider-dependency", kind: "depends_on", from: "mail-service", to: "email-provider" },
  ],
  flows: [{
    id: "invite-new-user",
    name: "invite_new_user",
    actors: [{ id: "owner", name: "Owner" }],
    steps: [
      { id: "owner-start", kind: "visit", target: { kind: "actor", actor: "owner" } },
      { id: "create-step", kind: "visit", target: { kind: "entity", entity: "create-invitation" } },
      { id: "store-step", kind: "visit", target: { kind: "entity", entity: "invitation-repository" } },
      {
        id: "new-user-branch", kind: "branch", name: "new_user", condition: "The invitee has no account.",
        steps: [
          { id: "mail-step", kind: "visit", target: { kind: "entity", entity: "mail-service" } },
          { id: "provider-step", kind: "visit", target: { kind: "entity", entity: "email-provider" } },
        ],
      },
    ],
  }],
};
