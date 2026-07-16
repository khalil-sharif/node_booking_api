import { IsDateString, IsOptional, IsUUID } from 'class-validator';

export class AvailabilityQueryDto {
  @IsUUID()
  serviceId: string;

  @IsOptional()
  @IsUUID()
  staffId?: string;

  @IsUUID()
  locationId: string;

  @IsDateString()
  dateFrom: string;

  @IsDateString()
  dateTo: string;
}
