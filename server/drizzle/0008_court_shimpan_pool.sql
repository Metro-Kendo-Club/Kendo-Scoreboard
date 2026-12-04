-- Court shimpan become a pool: {"shushin":1,"fukushin":[2,null]} becomes [1,2].
UPDATE `courts` SET `shimpan_json` = (
  SELECT CASE WHEN count(*) = 0 THEN NULL ELSE json_group_array(`value`) END
  FROM json_each(json_array(
    json_extract(`courts`.`shimpan_json`, '$.shushin'),
    json_extract(`courts`.`shimpan_json`, '$.fukushin[0]'),
    json_extract(`courts`.`shimpan_json`, '$.fukushin[1]')
  ))
  WHERE `value` IS NOT NULL
)
WHERE json_valid(`shimpan_json`) AND json_type(`shimpan_json`) = 'object';
