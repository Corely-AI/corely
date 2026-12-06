import { BadRequestException } from "@nestjs/common";
import { ZodError } from "zod";

/** Map schema failures to 400 without echoing submitted values. */
export async function parseTimeCommand<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ZodError) {
      throw new BadRequestException("Invalid time command");
    }
    throw error;
  }
}
