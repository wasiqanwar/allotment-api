import { EntityManager } from "typeorm";

// Locks the allotment rows a reservation touched, in date order. Every code path
// that changes counters takes its row locks in this order (create locks by date
// too), so concurrent requests wait for each other instead of deadlocking.
export async function lockReservationAllotments(
  manager: EntityManager,
  reservationId: string,
): Promise<void> {
  await manager.query(
    `SELECT a.id
       FROM allotments a
       JOIN reservation_dates rd ON rd.allotment_id = a.id
      WHERE rd.reservation_id = $1
      ORDER BY a.date
        FOR UPDATE OF a`,
    [reservationId],
  );
}

// Gives the held quantity of a reservation back to its allotment rows.
// The caller must already hold the reservation row lock.
export async function returnHeldCapacity(
  manager: EntityManager,
  reservationId: string,
): Promise<void> {
  await lockReservationAllotments(manager, reservationId);
  await manager.query(
    `UPDATE allotments a
        SET held = a.held - rd.quantity, updated_at = now()
       FROM reservation_dates rd
      WHERE rd.allotment_id = a.id AND rd.reservation_id = $1`,
    [reservationId],
  );
}

// Moves the held quantity of a reservation to booked on its allotment rows.
// The caller must already hold the reservation row lock.
export async function moveHeldToBooked(
  manager: EntityManager,
  reservationId: string,
): Promise<void> {
  await lockReservationAllotments(manager, reservationId);
  await manager.query(
    `UPDATE allotments a
        SET held = a.held - rd.quantity, booked = a.booked + rd.quantity, updated_at = now()
       FROM reservation_dates rd
      WHERE rd.allotment_id = a.id AND rd.reservation_id = $1`,
    [reservationId],
  );
}

// Gives the booked quantity of a cancelled reservation back to its allotment rows.
// The caller must already hold the reservation row lock.
export async function returnBookedCapacity(
  manager: EntityManager,
  reservationId: string,
): Promise<void> {
  await lockReservationAllotments(manager, reservationId);
  await manager.query(
    `UPDATE allotments a
        SET booked = a.booked - rd.quantity, updated_at = now()
       FROM reservation_dates rd
      WHERE rd.allotment_id = a.id AND rd.reservation_id = $1`,
    [reservationId],
  );
}
