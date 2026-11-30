# Plugging an agent into the Admissions & Ops workspace

The contract Taiwo's agent builds against (AO9.2). The endpoint list and every request, response and event schema at
the end of this guide are **generated from the code** (`backend/src/services/admissionsOps/agentContract.ts`, which
uses the same Zod schemas the routes validate with). A test renders them again and compares, so this guide cannot
drift from what the server does. The rules are enforced on the server, with one limit stated plainly below.

## How the agent connects

The agent acts **through a signed-in staff member's session**: it calls the same API that person can call, with that
person's admin token (an `Authorization: Bearer` header), and can never do more than that person can. A
company-managed identity of its own is a later decision (milestone M4). Until then, **every request the agent sends
must carry these headers**:

| Header | Value |
|---|---|
| `X-Ops-Actor` | `agent` |
| `X-Ops-Agent-Id` | a short stable name, for example `aura` (64 characters at most) |
| `X-Ops-Agent-Version` | the agent's version (32 characters at most) |

A request without `X-Ops-Actor: agent` is recorded as the person's own.

**The limit, until the agent has its own identity (milestone M4).** Because the agent uses the person's session, the
server can only recognise it by that header. Rules 1, 4 and 5 below bind everyone, person or agent, so they hold no
matter what. Rules 2, 3 and 6 hold only for requests that carry `X-Ops-Actor: agent`: an agent that leaves the header
off is indistinguishable from the staff member whose session it uses. Every agent client we connect must send the
header; a company-managed machine identity at M4 removes the dependence on it.

Transport is one interface (M0 Q7): plain HTTP for everything, plus one Server-Sent Events stream for Guide mode.

## Idempotency and privacy

`request_id` (8 to 64 letters, digits or dashes) makes an intent idempotent: sending the same one again returns the
first outcome and records nothing new. A replay never runs a read (its `result` is null); reading again needs a new
`request_id`, which is logged like any other call, so no read ever happens without its own audit row. It is a replay
only when the type, action, params and the signed-in caller all match the first request: a request id reused for
anything else runs nothing, answers `refused` with reason `request_id_reused`, and that refusal is logged under its
own id. An email address or a phone-shaped number in any parameter is stored as `[redacted]`.

## The rules

1. A level-5 action (refunds, recalls, payment adjustments, suspensions, forgiveness) **always** becomes an Approvals
   item (HTTP 202) and **never** executes. Any draft or send whose `recipients` names more than one person is level 5,
   whatever level the action declares.
2. The agent cannot approve or decline anything: `POST /approvals/:id/decide` with `X-Ops-Actor: agent` is a 403, and
   the refusal is logged. A level-5 item can only be decided by leadership (today: the owner).
3. **Modes are per person.** In **Answer** (the default) the agent's `navigate` and `annotate` are refused and logged.
   In **Guide** they are carried out on that person's open workspace (moving the screen, with any params as a filter;
   scrolling to and highlighting a `data-testid` target with a note) and logged with the mode; Guide changes no data.
   Putting a person in Guide is a permission (an owner or admin). **Operate is not built.**
4. An action marked `available: false` in the manifest is refused, not attempted. No level-4 action is authorized yet,
   so each one is prepared for a person like a level-3 draft.
5. Every request is written to an append-only audit log (the database refuses updates and deletes), with sensitive
   parameters redacted.
6. **Stop and the off switch.** The person's Stop drops them to Answer and is the next event their screen receives.
   An owner or admin can turn the agent off for everyone: every agent intent is then refused with reason
   `agent_turned_off`, each refusal logged, and every open screen is told.
7. Read actions (level 1 and 2, they change nothing) run straight away through `invoke` and answer with
   `result: { sample, data, sources }`; `sources` lists every record read, and the same list is stored in that request's
   audit row (`sources_read`). The manifest says which actions exist and which are available.

## The Guide stream

`GET /agent/stream` is opened by the workspace for the signed-in person. Open it with a client that can send the
`Authorization` header (the workspace uses `fetch`); never put the token in a URL. Each event has an `id:`; send the
last one you saw as `Last-Event-ID` when you reconnect and the server replays what you missed (it keeps the last 50
per person). A comment line arrives every 25 seconds to keep the connection open. A 401 or 403 means stop retrying.

<!-- BEGIN GENERATED CONTRACT (backend/src/services/admissionsOps/agentContract.ts; do not edit by hand) -->

## Endpoints (generated)

All paths are under `/api/admin/admissions-ops` and need the `admissions_ops` section.

| Method and path | Who | Purpose |
|---|---|---|
| `GET /agent/manifest` | anyone with the section | Every screen with its declared actions (level, kind, available, params) and suggestions. |
| `POST /agent/intents` | person or agent | navigate, invoke or annotate. Idempotent by request_id. A read answers with result; a draft waits in Approvals (202). |
| `GET /agent/session` | person or agent | Who the agent acts for, its mode and the levels it may run or only prepare. |
| `GET /agent/log` | anyone with the section | The append-only audit log, newest first, with filters. |
| `GET /agent/stream` | the signed-in person | Server-Sent Events to the signed-in person open workspace. Send Last-Event-ID to resume. Open with a header-capable client (the Bearer token), never a token in the URL. |
| `GET /agent/mode` | anyone with the section | The caller own mode, run number, whether the agent is on, and whether the caller may raise a mode. |
| `PUT /agent/mode` | a person, never the agent | Set a person mode. Guide is a permission (owner or admin); anyone may set Answer for themselves. |
| `POST /agent/stop` | a person, never the agent | Stop: the caller drops to Answer; the next stream event says so. |
| `PUT /agent/enabled` | owner or admin | The global switch. Off refuses every agent intent with reason agent_turned_off, each refusal logged. |
| `GET /agent/workspace` | the signed-in person | The Ask AURA workspace: request library, last run trail, ten-step investigation, done today, levels. |
| `POST /approvals/:id/decide` | a person, never the agent | Approve or hold an Approvals item. Level 5 only by leadership. |

### `GET /agent/manifest`

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "screens": {
      "minItems": 16,
      "maxItems": 16,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "route": {
            "type": "string",
            "pattern": "^\\/admin\\/admissions-ops.*"
          },
          "description": {
            "type": "string",
            "minLength": 1
          },
          "actions": {
            "minItems": 1,
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "pattern": "^[a-zA-Z0-9]+\\.[a-zA-Z0-9]+$"
                },
                "label": {
                  "type": "string",
                  "minLength": 1
                },
                "level": {
                  "anyOf": [
                    {
                      "type": "number",
                      "const": 1
                    },
                    {
                      "type": "number",
                      "const": 2
                    },
                    {
                      "type": "number",
                      "const": 3
                    },
                    {
                      "type": "number",
                      "const": 4
                    },
                    {
                      "type": "number",
                      "const": 5
                    }
                  ]
                },
                "kind": {
                  "type": "string",
                  "enum": [
                    "navigate",
                    "view",
                    "prepare",
                    "execute"
                  ]
                },
                "available": {
                  "type": "boolean"
                },
                "params": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "name": {
                        "type": "string",
                        "pattern": "^[a-zA-Z][a-zA-Z0-9]*$"
                      },
                      "type": {
                        "type": "string",
                        "enum": [
                          "string",
                          "date"
                        ]
                      },
                      "required": {
                        "type": "boolean"
                      }
                    },
                    "required": [
                      "name",
                      "type",
                      "required"
                    ],
                    "additionalProperties": false
                  }
                }
              },
              "required": [
                "id",
                "label",
                "level",
                "kind",
                "available",
                "params"
              ],
              "additionalProperties": false
            }
          },
          "suggestions": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "label": {
                  "type": "string"
                },
                "action": {
                  "type": "string"
                }
              },
              "required": [
                "label",
                "action"
              ],
              "additionalProperties": false
            }
          }
        },
        "required": [
          "id",
          "route",
          "description",
          "actions",
          "suggestions"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "screens"
  ],
  "additionalProperties": false
}
```

### `POST /agent/intents`

Request body:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "request_id": {
      "type": "string",
      "pattern": "^[A-Za-z0-9-]{8,64}$"
    },
    "type": {
      "type": "string",
      "enum": [
        "navigate",
        "invoke",
        "annotate"
      ]
    },
    "screen": {
      "type": "string",
      "enum": [
        "today",
        "admissions",
        "students",
        "student360",
        "academics",
        "payments",
        "tfcAudit",
        "support",
        "communications",
        "compliance",
        "reports",
        "weeklyReport",
        "agent",
        "approvals",
        "knowledge",
        "setup"
      ]
    },
    "action": {
      "type": "string",
      "pattern": "^[a-zA-Z0-9]+\\.[a-zA-Z0-9]+$"
    },
    "params": {
      "default": {},
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {
        "type": "string"
      }
    }
  },
  "required": [
    "request_id",
    "type",
    "screen",
    "params"
  ],
  "additionalProperties": false
}
```

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "request_id": {
      "type": "string"
    },
    "outcome": {
      "type": "string",
      "enum": [
        "done",
        "drafted",
        "sent_to_approval",
        "refused",
        "failed"
      ]
    },
    "reason": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "approval_id": {
      "anyOf": [
        {
          "type": "string",
          "format": "uuid",
          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$"
        },
        {
          "type": "null"
        }
      ]
    },
    "replayed": {
      "type": "boolean"
    },
    "result": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "sample": {
              "type": "boolean"
            },
            "data": {
              "oneOf": [
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "const": "search"
                    },
                    "query": {
                      "type": "string"
                    },
                    "hits": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "system": {
                            "type": "string"
                          },
                          "system_id": {
                            "type": "string"
                          },
                          "display_name": {
                            "type": "string"
                          },
                          "enterprise_ref": {
                            "anyOf": [
                              {
                                "type": "string"
                              },
                              {
                                "type": "null"
                              }
                            ]
                          }
                        },
                        "required": [
                          "system",
                          "system_id",
                          "display_name",
                          "enterprise_ref"
                        ],
                        "additionalProperties": false
                      }
                    },
                    "not_connected": {
                      "type": "array",
                      "items": {
                        "type": "string"
                      }
                    },
                    "skipped": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "system": {
                            "type": "string"
                          },
                          "error_class": {
                            "type": "string"
                          }
                        },
                        "required": [
                          "system",
                          "error_class"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "query",
                    "hits",
                    "not_connected",
                    "skipped"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "const": "students"
                    },
                    "rows": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "ref": {
                            "type": "string"
                          },
                          "name": {
                            "type": "string"
                          },
                          "academic": {
                            "type": "string"
                          },
                          "contract": {
                            "type": "string"
                          },
                          "financial": {
                            "type": "string"
                          },
                          "placement": {
                            "type": "string"
                          },
                          "needs_attention": {
                            "anyOf": [
                              {
                                "type": "string"
                              },
                              {
                                "type": "null"
                              }
                            ]
                          }
                        },
                        "required": [
                          "ref",
                          "name",
                          "academic",
                          "contract",
                          "financial",
                          "placement",
                          "needs_attention"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "rows"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "const": "summary"
                    },
                    "ref": {
                      "type": "string"
                    },
                    "name": {
                      "type": "string"
                    },
                    "statements": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "text": {
                            "type": "string",
                            "minLength": 1
                          },
                          "source": {
                            "anyOf": [
                              {
                                "type": "object",
                                "properties": {
                                  "system": {
                                    "type": "string",
                                    "minLength": 1
                                  },
                                  "ref": {
                                    "type": "string",
                                    "minLength": 1
                                  }
                                },
                                "required": [
                                  "system",
                                  "ref"
                                ],
                                "additionalProperties": false
                              },
                              {
                                "type": "null"
                              }
                            ]
                          }
                        },
                        "required": [
                          "text",
                          "source"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "ref",
                    "name",
                    "statements"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "const": "history"
                    },
                    "ref": {
                      "type": "string"
                    },
                    "source": {
                      "anyOf": [
                        {
                          "type": "string"
                        },
                        {
                          "type": "null"
                        }
                      ]
                    },
                    "events": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "system": {
                            "type": "string"
                          },
                          "at": {
                            "type": "string"
                          },
                          "summary": {
                            "type": "string"
                          }
                        },
                        "required": [
                          "system",
                          "at",
                          "summary"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "ref",
                    "source",
                    "events"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "const": "queue_item"
                    },
                    "id": {
                      "type": "string"
                    },
                    "statements": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "text": {
                            "type": "string",
                            "minLength": 1
                          },
                          "source": {
                            "anyOf": [
                              {
                                "type": "object",
                                "properties": {
                                  "system": {
                                    "type": "string",
                                    "minLength": 1
                                  },
                                  "ref": {
                                    "type": "string",
                                    "minLength": 1
                                  }
                                },
                                "required": [
                                  "system",
                                  "ref"
                                ],
                                "additionalProperties": false
                              },
                              {
                                "type": "null"
                              }
                            ]
                          }
                        },
                        "required": [
                          "text",
                          "source"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "id",
                    "statements"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "const": "failures"
                    },
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "enrollment_id": {
                            "type": "string"
                          },
                          "name": {
                            "type": "string"
                          },
                          "plan": {
                            "type": "string"
                          },
                          "what_happened": {
                            "type": "string"
                          },
                          "step": {
                            "type": "string"
                          }
                        },
                        "required": [
                          "enrollment_id",
                          "name",
                          "plan",
                          "what_happened",
                          "step"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "items"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "const": "follow_ups"
                    },
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "lead_id": {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          "name": {
                            "type": "string"
                          },
                          "due_at": {
                            "type": "string"
                          },
                          "last_contact_at": {
                            "anyOf": [
                              {
                                "type": "string"
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "channel": {
                            "anyOf": [
                              {
                                "type": "string"
                              },
                              {
                                "type": "null"
                              }
                            ]
                          }
                        },
                        "required": [
                          "lead_id",
                          "name",
                          "due_at",
                          "last_contact_at",
                          "channel"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "items"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "const": "policies"
                    },
                    "query": {
                      "type": "string"
                    },
                    "known": {
                      "type": "boolean"
                    },
                    "matches": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "doc_key": {
                            "type": "string"
                          },
                          "title": {
                            "type": "string"
                          },
                          "kind": {
                            "type": "string"
                          },
                          "area": {
                            "type": "string"
                          },
                          "version": {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          "effective_on": {
                            "type": "string"
                          },
                          "excerpt": {
                            "type": "string"
                          }
                        },
                        "required": [
                          "doc_key",
                          "title",
                          "kind",
                          "area",
                          "version",
                          "effective_on",
                          "excerpt"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "query",
                    "known",
                    "matches"
                  ],
                  "additionalProperties": false
                }
              ]
            },
            "sources": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "system": {
                    "type": "string",
                    "minLength": 1
                  },
                  "ref": {
                    "type": "string",
                    "minLength": 1
                  }
                },
                "required": [
                  "system",
                  "ref"
                ],
                "additionalProperties": false
              }
            }
          },
          "required": [
            "sample",
            "data",
            "sources"
          ],
          "additionalProperties": false
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "request_id",
    "outcome",
    "reason",
    "approval_id",
    "replayed",
    "result"
  ],
  "additionalProperties": false
}
```

### `GET /agent/session`

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "mode": {
      "type": "string"
    },
    "acting_for": {
      "type": "string"
    },
    "actor": {
      "type": "string",
      "enum": [
        "agent",
        "person"
      ]
    },
    "agent_id": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "runs_levels": {
      "type": "array",
      "items": {
        "type": "integer",
        "minimum": -9007199254740991,
        "maximum": 9007199254740991
      }
    },
    "approval_levels": {
      "type": "array",
      "items": {
        "type": "integer",
        "minimum": -9007199254740991,
        "maximum": 9007199254740991
      }
    },
    "may_decide_levels": {
      "type": "array",
      "items": {
        "type": "integer",
        "minimum": -9007199254740991,
        "maximum": 9007199254740991
      }
    }
  },
  "required": [
    "mode",
    "acting_for",
    "actor",
    "agent_id",
    "runs_levels",
    "approval_levels",
    "may_decide_levels"
  ],
  "additionalProperties": false
}
```

### `GET /agent/log`

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "rows": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "request_id": {
            "type": "string"
          },
          "created_at": {
            "type": "string"
          },
          "actor_kind": {
            "type": "string"
          },
          "agent_id": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "on_behalf_of": {
            "type": "string"
          },
          "mode": {
            "type": "string"
          },
          "intent_type": {
            "type": "string"
          },
          "screen": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "action": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "level": {
            "anyOf": [
              {
                "type": "integer",
                "minimum": -9007199254740991,
                "maximum": 9007199254740991
              },
              {
                "type": "null"
              }
            ]
          },
          "params": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          },
          "sources_read": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "system": {
                  "type": "string",
                  "minLength": 1
                },
                "ref": {
                  "type": "string",
                  "minLength": 1
                }
              },
              "required": [
                "system",
                "ref"
              ],
              "additionalProperties": false
            }
          },
          "outcome": {
            "type": "string"
          },
          "reason": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "approval_id": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "id",
          "request_id",
          "created_at",
          "actor_kind",
          "agent_id",
          "on_behalf_of",
          "mode",
          "intent_type",
          "screen",
          "action",
          "level",
          "params",
          "sources_read",
          "outcome",
          "reason",
          "approval_id"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "rows"
  ],
  "additionalProperties": false
}
```

### `GET /agent/stream`

Each event (`data:` line):

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "oneOf": [
    {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "navigate"
        },
        "screen": {
          "type": "string"
        },
        "params": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "string"
          }
        }
      },
      "required": [
        "type",
        "screen",
        "params"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "annotate"
        },
        "screen": {
          "type": "string"
        },
        "target": {
          "type": "string"
        },
        "note": {
          "type": "string"
        }
      },
      "required": [
        "type",
        "screen",
        "target",
        "note"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "mode"
        },
        "mode": {
          "type": "string",
          "enum": [
            "answer",
            "guide",
            "operate"
          ]
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "type",
        "mode",
        "reason"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "agent"
        },
        "enabled": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "enabled"
      ],
      "additionalProperties": false
    }
  ]
}
```

### `GET /agent/mode`

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "mode": {
      "type": "string",
      "enum": [
        "answer",
        "guide"
      ]
    },
    "run": {
      "type": "integer",
      "minimum": -9007199254740991,
      "maximum": 9007199254740991
    },
    "set_by": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "updated_at": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "enabled": {
      "type": "boolean"
    },
    "may_raise": {
      "type": "boolean"
    }
  },
  "required": [
    "mode",
    "run",
    "set_by",
    "updated_at",
    "enabled",
    "may_raise"
  ],
  "additionalProperties": false
}
```

### `PUT /agent/mode`

Request body:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "person": {
      "type": "string",
      "format": "email",
      "pattern": "^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$"
    },
    "mode": {
      "type": "string",
      "enum": [
        "answer",
        "guide"
      ]
    }
  },
  "required": [
    "person",
    "mode"
  ],
  "additionalProperties": false
}
```

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "mode": {
      "type": "string",
      "enum": [
        "answer",
        "guide"
      ]
    },
    "run": {
      "type": "integer",
      "minimum": -9007199254740991,
      "maximum": 9007199254740991
    }
  },
  "required": [
    "mode",
    "run"
  ],
  "additionalProperties": false
}
```

### `POST /agent/stop`

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "mode": {
      "type": "string",
      "enum": [
        "answer",
        "guide"
      ]
    },
    "run": {
      "type": "integer",
      "minimum": -9007199254740991,
      "maximum": 9007199254740991
    }
  },
  "required": [
    "mode",
    "run"
  ],
  "additionalProperties": false
}
```

### `PUT /agent/enabled`

Request body:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "enabled": {
      "type": "boolean"
    }
  },
  "required": [
    "enabled"
  ],
  "additionalProperties": false
}
```

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "enabled": {
      "type": "boolean"
    }
  },
  "required": [
    "enabled"
  ],
  "additionalProperties": false
}
```

### `GET /agent/workspace`

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "library": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "area": {
            "type": "string"
          },
          "requests": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "text": {
                  "type": "string"
                },
                "action": {
                  "type": "string"
                },
                "screen": {
                  "type": "string"
                },
                "level": {
                  "anyOf": [
                    {
                      "type": "integer",
                      "minimum": -9007199254740991,
                      "maximum": 9007199254740991
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "available": {
                  "type": "boolean"
                }
              },
              "required": [
                "text",
                "action",
                "screen",
                "level",
                "available"
              ],
              "additionalProperties": false
            }
          }
        },
        "required": [
          "area",
          "requests"
        ],
        "additionalProperties": false
      }
    },
    "trail": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "n": {
            "type": "integer",
            "minimum": -9007199254740991,
            "maximum": 9007199254740991
          },
          "at": {
            "type": "string",
            "format": "date-time",
            "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))T(?:(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z|([+-](?:[01]\\d|2[0-3]):[0-5]\\d)))$"
          },
          "screen": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "action": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "label": {
            "type": "string"
          },
          "intent": {
            "type": "string"
          },
          "outcome": {
            "type": "string"
          },
          "reason": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "mode": {
            "type": "string"
          },
          "records": {
            "type": "integer",
            "minimum": -9007199254740991,
            "maximum": 9007199254740991
          }
        },
        "required": [
          "n",
          "at",
          "screen",
          "action",
          "label",
          "intent",
          "outcome",
          "reason",
          "mode",
          "records"
        ],
        "additionalProperties": false
      }
    },
    "investigation": {
      "minItems": 10,
      "maxItems": 10,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "n": {
            "type": "integer",
            "minimum": -9007199254740991,
            "maximum": 9007199254740991
          },
          "label": {
            "type": "string"
          },
          "state": {
            "type": "string",
            "enum": [
              "checked",
              "not_checked"
            ]
          },
          "systems": {
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "note": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "n",
          "label",
          "state",
          "systems",
          "note"
        ],
        "additionalProperties": false
      }
    },
    "today": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "action": {
            "type": "string"
          },
          "label": {
            "type": "string"
          },
          "first_at": {
            "type": "string",
            "format": "date-time",
            "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))T(?:(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z|([+-](?:[01]\\d|2[0-3]):[0-5]\\d)))$"
          },
          "n": {
            "type": "integer",
            "minimum": -9007199254740991,
            "maximum": 9007199254740991
          },
          "outcome": {
            "type": "string"
          }
        },
        "required": [
          "action",
          "label",
          "first_at",
          "n",
          "outcome"
        ],
        "additionalProperties": false
      }
    },
    "levels": {
      "minItems": 5,
      "maxItems": 5,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "level": {
            "type": "integer",
            "minimum": -9007199254740991,
            "maximum": 9007199254740991
          },
          "name": {
            "type": "string"
          },
          "what": {
            "type": "string"
          }
        },
        "required": [
          "level",
          "name",
          "what"
        ],
        "additionalProperties": false
      }
    },
    "run_started": {
      "anyOf": [
        {
          "type": "string",
          "format": "date-time",
          "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))T(?:(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z|([+-](?:[01]\\d|2[0-3]):[0-5]\\d)))$"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "library",
    "trail",
    "investigation",
    "today",
    "levels",
    "run_started"
  ],
  "additionalProperties": false
}
```

### `POST /approvals/:id/decide`

Request body:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "decision": {
      "type": "string",
      "enum": [
        "approve",
        "hold"
      ]
    }
  },
  "required": [
    "decision"
  ],
  "additionalProperties": false
}
```

Response:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "status": {
      "type": "string",
      "const": "decided"
    },
    "approval_id": {
      "type": "string",
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$"
    },
    "decision": {
      "type": "string",
      "enum": [
        "approved",
        "held"
      ]
    },
    "decided_by": {
      "type": "string"
    },
    "already": {
      "type": "boolean"
    }
  },
  "required": [
    "status",
    "approval_id",
    "decision",
    "decided_by",
    "already"
  ],
  "additionalProperties": false
}
```

<!-- END GENERATED CONTRACT -->
