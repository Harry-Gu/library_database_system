-- psql 入口。相对路径以本文件为基准。先执行 01_schema.sql。
\set ON_ERROR_STOP on
\ir functions/01_auth.sql
\ir functions/01_credit.sql
\ir functions/02_reservations.sql
\ir functions/03_maintenance.sql
\ir functions/04_availability.sql
\ir functions/05_reporting.sql
\ir functions/06_navigation.sql
