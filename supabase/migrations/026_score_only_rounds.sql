-- 026_score_only_rounds.sql
-- Score-only rounds (DL-029): scorecard entry for rounds played without time/
-- memory to log shots. They feed SCORING analytics (distribution, vs par,
-- records, birdies) but are INVISIBLE to strokes-gained / shot analytics.
--
-- The wall is enforced by ABSENCE of data, not a filter: a score-only round
-- writes nothing to `shots`, so every SG/shot analytic (which reads `shots`)
-- can't see it. Per-hole scores live in their own `hole_scores` table.
--
-- Model note vs D-01 (derive, don't store): rounds normally derive their score
-- from shots. A score-only round has no shots to derive from, so the per-hole
-- score IS stored here — a SCOPED exception, exactly like practice games store
-- raw per-ball `strokes` (D-01/DL-022 precedent). Real rounds still derive.

-- Round entry mode. Existing rounds are all shot-logged → 'full'. Enforced by
-- Zod only (D-02); no DB CHECK, mirroring the enum convention (migration 013).
alter table public.rounds
  add column if not exists entry_mode text not null default 'full';

-- Per-hole scores for score_only rounds. One row per scored hole. Deleting the
-- round cascades these away (so the round-delete action needs no extra work,
-- and the sandbox purge that deletes old rounds reaps them too).
create table if not exists public.hole_scores (
  id         uuid primary key default extensions.uuid_generate_v4(),
  round_id   uuid not null references public.rounds (id) on delete cascade,
  user_id    uuid not null,
  hole       int  not null check (hole >= 1 and hole <= 18),
  -- Hayden Lake (and every course here) is par 3/4/5 — match shots.par + course_holes.par.
  par        int  not null check (par = any (array[3, 4, 5])),
  -- Gross strokes on the hole (the one required input; >= 1).
  strokes    int  not null check (strokes >= 1),
  -- Picked up / conceded: flagged and excluded from scoring, like an incomplete
  -- full-round hole (no Make). Kept for parity, not scored.
  conceded   boolean not null default false,
  created_at timestamptz not null default now(),
  unique (round_id, hole)
);

-- Analytics load a scope's scores the same way as rounds: all rows for a user_id.
create index if not exists hole_scores_user_idx
  on public.hole_scores (user_id);
create index if not exists hole_scores_round_idx
  on public.hole_scores (round_id);

-- Extend the sandbox seed to clone the owner's score-only rounds' hole_scores,
-- so a guest sees the owner's scorecards too (parity with rounds/shots/practice).
-- The rounds themselves are already cloned by the existing seed (all rounds,
-- entry_mode included via a bare copy below); here we map old→new round ids for
-- the score-only ones and copy their hole_scores. created_at = now() so purge
-- timing tracks when the sandbox was seeded.
create or replace function public.seed_sandbox(p_target uuid)
returns void
language plpgsql
as $function$
declare
  v_owner uuid := '1b3a0171-726e-4c64-a8e0-f97a717f2851';
begin
  if p_target = v_owner then return; end if;
  if exists (select 1 from rounds where user_id = p_target) then return; end if;

  with
  cmap as materialized (
    select id as old_id, extensions.uuid_generate_v4() as new_id
    from courses where user_id = v_owner
  ),
  ins_courses as (
    insert into courses (id, user_id, name, created_at)
    select cmap.new_id, p_target, c.name, now()
    from courses c join cmap on cmap.old_id = c.id
    returning 1
  ),
  ins_holes as (
    insert into course_holes (id, course_id, hole_number, par, trouble_left, trouble_right)
    select extensions.uuid_generate_v4(), cmap.new_id, h.hole_number, h.par,
           h.trouble_left, h.trouble_right
    from course_holes h join cmap on cmap.old_id = h.course_id
    returning 1
  ),
  tmap as materialized (
    select t.id as old_id, extensions.uuid_generate_v4() as new_id, cmap.new_id as new_course
    from course_tees t join cmap on cmap.old_id = t.course_id
  ),
  ins_tees as (
    insert into course_tees (id, course_id, name, color, sort_order)
    select tmap.new_id, tmap.new_course, t.name, t.color, t.sort_order
    from course_tees t join tmap on tmap.old_id = t.id
    returning 1
  ),
  ins_yard as (
    insert into tee_yardages (id, tee_id, hole_number, yardage)
    select extensions.uuid_generate_v4(), tmap.new_id, y.hole_number, y.yardage
    from tee_yardages y join tmap on tmap.old_id = y.tee_id
    returning 1
  ),
  ins_clubs as (
    insert into clubs (id, user_id, name, sort_order, created_at)
    select extensions.uuid_generate_v4(), p_target, c.name, c.sort_order, now()
    from clubs c where c.user_id = v_owner
    returning 1
  ),
  rmap as materialized (
    select id as old_id, extensions.uuid_generate_v4() as new_id
    from rounds where user_id = v_owner
  ),
  ins_rounds as (
    insert into rounds (id, user_id, date, session_type, notes, created_at,
                        course_id, tee_id, starting_hole, entry_mode)
    select rmap.new_id, p_target, r.date, r.session_type, r.notes, now(),
           cmap.new_id, tmap.new_id, r.starting_hole, r.entry_mode
    from rounds r
    join rmap on rmap.old_id = r.id
    left join cmap on cmap.old_id = r.course_id
    left join tmap on tmap.old_id = r.tee_id
    where r.user_id = v_owner
    returning 1
  ),
  ins_shots as (
    insert into shots (id, user_id, round_id, hole, par, shot_no, club, yardage,
                       execution, result, miss_direction, putt_side, putt_length,
                       penalty, notes, created_at, conceded, start_lie,
                       distance_unit, start_lie_manual, decision_quality,
                       obstruction, shot_shape, shot_contact, shot_start, target_offset)
    select extensions.uuid_generate_v4(), p_target, rmap.new_id, s.hole, s.par,
           s.shot_no, s.club, s.yardage, s.execution, s.result, s.miss_direction,
           s.putt_side, s.putt_length, s.penalty, s.notes, now(), s.conceded,
           s.start_lie, s.distance_unit, s.start_lie_manual, s.decision_quality,
           s.obstruction, s.shot_shape, s.shot_contact, s.shot_start, s.target_offset
    from shots s
    join rmap on rmap.old_id = s.round_id
    where s.user_id = v_owner
    returning 1
  )
  -- Score-only rounds' per-hole scores (DL-029).
  insert into hole_scores (id, round_id, user_id, hole, par, strokes, conceded, created_at)
  select extensions.uuid_generate_v4(), rmap.new_id, p_target, hs.hole, hs.par,
         hs.strokes, hs.conceded, now()
  from hole_scores hs
  join rmap on rmap.old_id = hs.round_id
  where hs.user_id = v_owner;

  -- Practice games (DL-022): clone the owner's sessions + per-ball results.
  with pmap as materialized (
    select id as old_id, extensions.uuid_generate_v4() as new_id
    from practice_sessions where user_id = v_owner
  ),
  ins_sessions as (
    insert into practice_sessions (id, user_id, game_id, played_on, created_at)
    select pmap.new_id, p_target, ps.game_id, ps.played_on, now()
    from practice_sessions ps join pmap on pmap.old_id = ps.id
    returning 1
  )
  insert into practice_results (id, session_id, station_index, ball_index,
                                strokes, putts, finish)
  select extensions.uuid_generate_v4(), pmap.new_id, pr.station_index,
         pr.ball_index, pr.strokes, pr.putts, pr.finish
  from practice_results pr
  join pmap on pmap.old_id = pr.session_id;
end;
$function$;
