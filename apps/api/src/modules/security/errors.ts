import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';

/** Small helpers so services throw the same problem shapes. The core exception filter renders them as problem+json. */
export const notFound = (what: string): NotFoundException => new NotFoundException(`${what} not found`);
export const badRequest = (msg: string, errors?: { field: string; message: string }[]): BadRequestException =>
  new BadRequestException(errors ? { message: msg, errors } : msg);
export const conflict = (msg: string): ConflictException => new ConflictException(msg);
export const forbidden = (msg: string): ForbiddenException => new ForbiddenException(msg);
export const unauthorized = (msg: string): UnauthorizedException => new UnauthorizedException(msg);
