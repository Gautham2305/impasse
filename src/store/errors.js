// @ts-check
/** Error codes shared by services, actions and the UI (blueprint §11). */
export class ImpasseError extends Error {
  /** @param {string} code @param {string} message @param {Record<string, unknown>} [details] */
  constructor(code, message, details) {
    super(message);
    this.name = 'ImpasseError';
    this.code = code;
    this.details = details;
  }
}

/** A transaction condition failed (compare-and-swap lost). Retryable. */
export class TxnConflictError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'TxnConflictError';
    this.code = 'TXN_CONFLICT';
  }
}

/** A storage limit would be exceeded. Not retryable. */
export class StoreLimitError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'StoreLimitError';
    this.code = 'CAPACITY';
  }
}
