set client_min_messages = warning;

-- No Object has a viewer and every one is in a Domain. One thing is answered
-- otherwise: someone who only looks on in a Domain adds no file to its Objects
-- and, from outside the Space, does not work on their Portfolio.
select t.capture('after');
select t.ok((select count(*) > 5000 from t.answers where label = 'before'), 'the oracle asked');
select t.same('^(attach to |see portfolio p_open)');
select t.equal((select string_agg(question || ' ' || who || ': ' || before || ' -> ' || after, ', ' order by question, who) from t.differences()),
               'attach to o_archived domain_viewer: 1 -> error 42501, attach to o_archived guest_viewer: 1 -> error 42501, attach to o_nolead domain_viewer: 1 -> error 42501, attach to o_nolead guest_viewer: 1 -> error 42501, attach to o_open domain_viewer: 1 -> error 42501, attach to o_open guest_viewer: 1 -> error 42501, attach to o_shared domain_viewer: 1 -> error 42501, attach to o_shared guest_viewer: 1 -> error 42501, see portfolio p_open guest_viewer: true -> false', 'what differs');
