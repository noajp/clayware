set client_min_messages = warning;

-- No Object has a viewer and every one is in a Domain: nothing is answered
-- otherwise.
select t.capture('after');
select t.ok((select count(*) > 5000 from t.answers where label = 'before'), 'the oracle asked');
select t.same();
