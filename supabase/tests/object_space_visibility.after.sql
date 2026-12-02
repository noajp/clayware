set client_min_messages = warning;

-- Every Object here is in a Domain: nobody is shown, may do or is told
-- anything else than before. Only the server is refused one thing: a link
-- between a Portfolio and an Object of different Spaces.
select t.capture('after');
select t.ok((select count(*) > 5000 from t.answers where label = 'before'), 'the oracle asked');
select t.same('^link Portfolio o_other$');
select t.equal((select string_agg(who || ' ' || before || ' -> ' || after, ', ') from t.differences()), 'server 1 -> error 23514', 'what differs');
