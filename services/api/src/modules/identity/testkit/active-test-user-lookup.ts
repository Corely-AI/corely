import type { UserRepositoryPort } from "../application/ports/user-repository.port";
import { User } from "../domain/entities/user.entity";
import { Email } from "../domain/value-objects/email.vo";
// Synthetic lookup for isolated policy/HTTP tests that do not compose the database adapter.
export function createActiveTestUserLookup(): Pick<UserRepositoryPort, "findById"> {
  return {
    findById: async (id) => User.create(id, Email.create("active@example.test"), "synthetic-hash"),
  };
}
