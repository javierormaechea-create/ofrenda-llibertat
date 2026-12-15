-- Retira la función de auditoría de cuatro argumentos.
--
-- La web publicada ya llama a `admin_list_audit_pagina` (0024), que hace lo
-- mismo y además pagina, filtra por acción y recibe el cursor. La función
-- vieja se queda sin uso y se borra para no mantener dos copias del mismo
-- criterio de búsqueda.
--
-- No toca los datos: el rastro de `audit_log` sigue igual.

drop function if exists public.admin_list_audit(date, date, text, int);
