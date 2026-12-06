-- The no-name customer is called "Cash" everywhere (was "Walk-in Customer").
update public.customers set name = 'Cash' where is_walk_in and name = 'Walk-in Customer';
