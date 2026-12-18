import { ApiProperty } from "@nestjs/swagger";

export class VenueUnitDto {
  @ApiProperty({ format: "uuid", example: "2b7d9f10-3c4e-4a5b-8d6e-7f8a9b0c1d2e" })
  id!: string;

  @ApiProperty({ example: "Garden Room" })
  name!: string;
}

export class VenueResponseDto {
  @ApiProperty({ format: "uuid", example: "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f" })
  id!: string;

  @ApiProperty({ example: "Harborview Pavilion" })
  name!: string;

  @ApiProperty({ example: "Marlowe Bay" })
  city!: string;

  @ApiProperty({ type: [VenueUnitDto], description: "Units of the venue, by name" })
  units!: VenueUnitDto[];
}

export class AvailabilityDayDto {
  @ApiProperty({ format: "date", example: "2027-03-01" })
  date!: string;

  @ApiProperty({ example: 10 })
  capacity!: number;

  @ApiProperty({ example: 2 })
  held!: number;

  @ApiProperty({ example: 3 })
  booked!: number;

  @ApiProperty({ example: 5, description: "capacity minus held minus booked" })
  available!: number;
}

export class AvailabilityResponseDto {
  @ApiProperty({ format: "uuid", example: "2b7d9f10-3c4e-4a5b-8d6e-7f8a9b0c1d2e" })
  unitId!: string;

  @ApiProperty({ example: "Garden Room" })
  unitName!: string;

  @ApiProperty({ format: "uuid", example: "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f" })
  venueId!: string;

  @ApiProperty({ format: "date", example: "2027-03-01", description: "Start of the range, inclusive" })
  from!: string;

  @ApiProperty({ format: "date", example: "2027-03-04", description: "End of the range, exclusive" })
  to!: string;

  @ApiProperty({
    type: [AvailabilityDayDto],
    description: "One entry per date that has an allotment. Dates without an allotment are left out",
  })
  days!: AvailabilityDayDto[];
}
