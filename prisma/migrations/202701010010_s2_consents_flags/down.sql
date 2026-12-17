-- evo:destroys-data
DROP TABLE IF EXISTS consents;
DROP TABLE IF EXISTS feature_flags;
DELETE FROM consent_texts WHERE kind IN ('health','health_diary','meal_ai','album','album_coach','bodyfat');
