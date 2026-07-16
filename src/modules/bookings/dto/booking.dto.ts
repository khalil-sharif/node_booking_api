import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { BookingStatus, RecurringPattern } from '@prisma/client';

export class CreateBookingDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() customerName?: string;
  @IsOptional() @IsString() customerEmail?: string;
  @IsOptional() @IsString() customerPhone?: string;

  @IsUUID() serviceId: string;

  /** Optional — when omitted the system auto-assigns an available staff member. */
  @IsOptional() @IsUUID() staffId?: string;

  @IsUUID() locationId: string;

  /** ISO-8601 with offset, e.g. 2026-08-01T09:00:00-04:00. Stored as UTC. */
  @IsDateString() startTime: string;

  @IsOptional() @IsString() notes?: string;
}

export class RescheduleBookingDto {
  @IsDateString() startTime: string;
  @IsOptional() @IsUUID() staffId?: string;
}

export class CancelBookingDto {
  @IsOptional() @IsString() cancellationReason?: string;
}

export class CreateRecurringBookingDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() customerName?: string;
  @IsOptional() @IsString() customerEmail?: string;

  @IsUUID() serviceId: string;
  @IsUUID() staffId: string;
  @IsUUID() locationId: string;

  @IsDateString() startTime: string;

  @IsEnum(RecurringPattern) pattern: RecurringPattern;

  @IsDateString() endDate: string;

  @IsOptional() @IsString() notes?: string;
}

export class ListBookingsDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() staffId?: string;
  @IsOptional() @IsUUID() serviceId?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsEnum(BookingStatus) status?: BookingStatus;
  @IsOptional() @IsDateString() dateFrom?: string;
  @IsOptional() @IsDateString() dateTo?: string;

  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) limit?: number;
}

export class WalkInDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() customerName?: string;
  @IsOptional() @IsString() customerEmail?: string;
  @IsUUID() serviceId: string;
  @IsOptional() @IsUUID() staffId?: string;
  @IsUUID() locationId: string;
  @IsOptional() @IsBoolean() startNow?: boolean;
}
