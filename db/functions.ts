// Vite 和 esbuild 静态打包 SQL 文本，生产环境不依赖源文件。
import auth from "./sql/functions/01_auth.sql";
import credit from "./sql/functions/01_credit.sql";
import reservations from "./sql/functions/02_reservations.sql";
import maintenance from "./sql/functions/03_maintenance.sql";
import availability from "./sql/functions/04_availability.sql";
import reporting from "./sql/functions/05_reporting.sql";
import navigation from "./sql/functions/06_navigation.sql";

export const functionsSql = [auth, credit, reservations, maintenance, availability, reporting, navigation].join("\n");
