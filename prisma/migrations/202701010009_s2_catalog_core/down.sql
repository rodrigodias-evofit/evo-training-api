-- evo:destroys-data
DROP TABLE exercise_substitutes;
DROP TABLE exercise_equipment;
DROP TABLE exercises;
DROP FUNCTION exercise_child_tenant_guard();
DROP FUNCTION exercise_substitute_ref_guard();
DROP TABLE movement_patterns;
DROP TABLE equipment_types;
