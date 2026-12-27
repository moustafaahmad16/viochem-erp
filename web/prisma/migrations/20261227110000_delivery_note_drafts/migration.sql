-- A delivery note starts as a draft, and gets its number (typed in by the user) when confirmed.
ALTER TYPE "DeliveryNoteStatus" ADD VALUE 'DRAFT' BEFORE 'OPEN';
