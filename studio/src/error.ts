export class StudioError extends Error {
  readonly code: string
  readonly status: number
  readonly retryable: boolean
  readonly requestId?: string

  constructor(details: { code: string; status: number; message: string; retryable: boolean; requestId?: string }) {
    super(details.message)
    this.code = details.code
    this.status = details.status
    this.retryable = details.retryable
    this.requestId = details.requestId
  }
}
