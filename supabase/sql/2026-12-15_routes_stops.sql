-- Étapes d'un parcours tracé (15/12/2026) : points utiles choisis par « Passer par ce point » dans le planificateur,
-- gardés avec le parcours pour les retrouver sur les autres appareils. Liste [[lat, lon, nom, type], …], 60 au plus.
-- Colonne facultative : les pages qui ne la connaissent pas (index.html, apps déjà publiées) ne sont pas touchées.
-- Les règles d'accès de la table (chacun ses parcours) s'appliquent telles quelles.
alter table public.routes add column if not exists stops jsonb;
