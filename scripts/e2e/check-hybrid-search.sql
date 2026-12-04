begin;

insert into gfo_user (id, name, email)
values ('search-check-a', 'Search Candidate A', 'search-a@example.test'),
       ('search-check-b', 'Search Candidate B', 'search-b@example.test');

insert into gfo_candidates (user_id, location, resume_url)
values ('search-check-a', 'Remote', 'fixture-a.pdf'),
       ('search-check-b', 'Remote', 'fixture-b.pdf');

insert into gfo_candidate_resume_chunks (id, candidate_user_id, chunk_content, chunk_index)
values ('search-check-a-0', 'search-check-a', 'Ingestionfixture with Go', 0),
       ('search-check-a-1', 'search-check-a', 'Ingestionfixture with Python', 1),
       ('search-check-b-0', 'search-check-b', 'Ingestionfixture with SQL', 0);

do $$
declare
  result_count integer;
  candidate_count integer;
begin
  select count(*), count(distinct candidate_id)
  into result_count, candidate_count
  from match_candidates_hybrid(null, 'ingestionfixture');

  if result_count <> 2 or candidate_count <> 2 then
    raise exception 'Expected two unique candidates, got % rows and % candidates', result_count, candidate_count;
  end if;

  if exists (
    select 1
    from pg_roles
    where rolname in ('anon', 'authenticated')
      and has_function_privilege(rolname, 'match_candidates_hybrid(vector,text,float,int,int,text[])', 'execute')
  ) then
    raise exception 'Hybrid search can only run from the server';
  end if;
end;
$$;

rollback;
