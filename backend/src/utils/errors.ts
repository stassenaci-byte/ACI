import { jsonError } from "../http/response.js";
import {
  R2AuthorizationError,
  R2ConfigError,
  R2NotFoundError,
  R2StorageError,
  R2ValidationError,
} from "../storage/r2.js";
import { DriveAuthExpiredError, OAuthValidationError } from "../drive/oauth.js";
import { DriveApiError } from "../drive/client.js";

export function mapStorageAndDriveError(err: unknown): Response | null {
  if (
    err instanceof R2ConfigError ||
    err instanceof R2ValidationError ||
    err instanceof R2AuthorizationError ||
    err instanceof R2StorageError
  ) {
    return jsonError(err.httpStatus, err.code, err.message);
  }
  if (err instanceof R2NotFoundError) {
    return jsonError(404, err.code, err.message);
  }
  if (err instanceof DriveAuthExpiredError) {
    return jsonError(401, "DRIVE_AUTH_EXPIRED", err.message);
  }
  if (err instanceof DriveApiError) {
    return jsonError(err.httpStatus, err.code, err.message);
  }
  if (err instanceof OAuthValidationError) {
    return jsonError(400, "DRIVE_SLOT_ERROR", err.message);
  }
  return null;
}
