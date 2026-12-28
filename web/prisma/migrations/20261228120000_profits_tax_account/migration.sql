-- Commercial and industrial profits tax (أ.ت.ص) paid at customs on imports. It is withheld at source,
-- an advance on VIOCHEM's income tax, so it is a current asset with a debit balance and not part of
-- the goods' cost. Shipment costs of that kind post here.
INSERT INTO "LedgerAccount" ("code", "name", "section", "system") VALUES
  ('1460', 'Withholding tax (commercial and industrial profits)', 'CURRENT_ASSETS', false)
ON CONFLICT ("code") DO NOTHING;
