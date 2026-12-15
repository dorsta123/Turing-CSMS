import type { Problem } from '@turing/shared'
import type { FastifyReply } from 'fastify'
import type { z } from 'zod'

export type { Problem }

const issuesOf = (error: z.ZodError): Problem['details'] =>
  error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message }))

/** Reply 400 with what the schema objected to. */
export const badRequest = (reply: FastifyReply, error: z.ZodError, message: string): Problem => {
  void reply.code(400)
  return { error: message, details: issuesOf(error) }
}

export const notFound = (reply: FastifyReply, message: string): Problem => {
  void reply.code(404)
  return { error: message }
}

/** Reply 409: the request was well-formed but cannot be carried out as asked. */
export const conflict = (reply: FastifyReply, message: string): Problem => {
  void reply.code(409)
  return { error: message }
}
