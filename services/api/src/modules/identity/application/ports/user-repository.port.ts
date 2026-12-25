import { type TransactionContext } from "@corely/kernel";
import { type User } from "../../domain/entities/user.entity";
import { ConflictError } from "../../../../shared/errors/domain-errors";

/** Another user already has the email, possibly inserted since it was last checked. */
export class UserEmailTakenError extends ConflictError {
  constructor() {
    super("User with this email already exists");
  }
}

/**
 * User Repository Port (Interface)
 * Abstracts data persistence for User entity
 */
export interface UserRepositoryPort {
  /**
   * Create a new user
   * @throws UserEmailTakenError when the email is already in use
   */
  create(user: User, tx?: TransactionContext): Promise<User>;

  /**
   * Find user by ID
   */
  findById(id: string, tx?: TransactionContext): Promise<User | null>;

  /**
   * Find user by email
   */
  findByEmail(email: string, tx?: TransactionContext): Promise<User | null>;

  /**
   * Check if user with email exists
   */
  emailExists(email: string, tx?: TransactionContext): Promise<boolean>;

  /**
   * Update user (status, name, etc.)
   */
  update(user: User, tx?: TransactionContext): Promise<User>;
}

export const USER_REPOSITORY_TOKEN = "identity/user-repository";
