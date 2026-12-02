# An Object written while its Domain moves to another Space ends in the Space
# the Domain ends in, whichever of the two is first. Sourced by run.sh, in the
# database $db that object_space.sql left.
in_place() { # what
  run "$db" <<SQL
do \$\$
begin
  perform t.equal((select string_agg(o.name || ' in ' || coalesce(t.n(o.activity_space_id), 'no Space') || ', its Domain in ' || coalesce(t.n(d.activity_space_id), 'no Space'), '; ' order by o.name)
                     from public.objects o join public.domains d on d.id = o.domain_id
                    where o.activity_space_id is distinct from d.activity_space_id), null, '$1');
end \$\$;
SQL
}
move="update public.domains set activity_space_id = t.id('%s') where id = t.id('d_open')"

together "$db" "$(printf "$move" s2)" "insert into public.objects (name, domain_id) values ('Race', t.id('d_open'))" || return 1
in_place 'made while the Domain moves' || return 1
run "$db" -c "do \$\$ begin perform t.equal((select t.n(activity_space_id) from public.objects where name = 'Race'), 's2', 'the Object made meanwhile'); end \$\$" || return 1

together "$db" "$(printf "$move" s1)" "update public.objects set domain_id = t.id('d_open') where id = t.id('o_other')" || return 1
in_place 'moved into the Domain while it moves' || return 1

together "$db" "insert into public.objects (name, domain_id) values ('Race back', t.id('d_open'))" "$(printf "$move" s2)" || return 1
in_place 'the Domain moved while an Object is made' || return 1

together "$db" "delete from public.activity_spaces where id = t.id('s2')" "insert into public.objects (name, domain_id) values ('Race end', t.id('d_open'))" || return 1
in_place 'made while the Space is deleted' || return 1
