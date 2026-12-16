<!-- api-last-reviewed: 2026-12-01 -->

# Example API requirements

The local demo implements the following read-only endpoints:

| Method | Path | Requirement |
|---|---|---|
| GET | `/pets` | List pets. `limit` is optional and ranges from 1 to 50. |
| GET | `/pets/{petId}` | Retrieve a pet by its required identifier. |
| POST | `/pets` | Create a pet with the documented request fields. |

`Pet.name` and `Pet.birthDate` are required; `Pet.tag` and `Pet.lastSeenAt` are optional.
Dates use ISO `date` and `date-time` formats in the OpenAPI contract.
