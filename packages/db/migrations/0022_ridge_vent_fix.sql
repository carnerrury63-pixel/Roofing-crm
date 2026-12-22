-- 0022: The sample shingle options pointed ridge vent at a Lomanco 750 box vent. Point them
-- at a 4 ft ridge vent stick (Lomanco Omniridge Pro 4'). Bundle and roll coverage now comes
-- from each item's own description, so no coverage numbers change here.

UPDATE shingle_options
   SET items = jsonb_set(items, '{ridgeVent}', '{"itemNumber": "17LOORPR4N"}'::jsonb)
 WHERE items -> 'ridgeVent' ->> 'itemNumber' = '17LO750BK';
