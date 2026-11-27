import { z } from 'zod';

export type PageInfo = { endCursor: string | null; hasNextPage: boolean };
export type ListEnvelope<T> = { data: T[]; pageInfo: PageInfo; totalCount: number };
export type SingleEnvelope<T> = { data: T };

/** RFC 7807 problem details, served as `application/problem+json`. */
export type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  detail?: string;
  errors?: { field: string; message: string }[];
};

export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  errors: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
});

export const PageInfoSchema = z.object({ endCursor: z.string().nullable(), hasNextPage: z.boolean() });
export const listEnvelopeSchema = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), pageInfo: PageInfoSchema, totalCount: z.number().int() });
export const singleEnvelopeSchema = <T extends z.ZodType>(item: T) => z.object({ data: item });

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';
export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;
