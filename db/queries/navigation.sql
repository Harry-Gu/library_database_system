-- name: nodes
SELECT node_id,floor_id,name,kind,ST_X(position) AS x,ST_Y(position) AS y,accessible
FROM nav_node WHERE floor_id=$1 ORDER BY kind,node_id;

-- name: edges
SELECT from_node_id,to_node_id,ST_Length(path) AS length_m,accessible FROM nav_edge WHERE from_node_id IN (SELECT node_id FROM nav_node WHERE floor_id=$1);

-- name: approach
SELECT n.node_id, s.seat_code,
       ST_X(s.position) AS seat_x, ST_Y(s.position) AS seat_y,
       ST_X(a.pt) AS approach_x, ST_Y(a.pt) AS approach_y,
       ST_Distance(n.position, a.pt) + ST_Distance(a.pt, s.position) AS distance
FROM seat s
CROSS JOIN LATERAL (SELECT seat_approach_point(s.seat_id) AS pt) a
JOIN nav_node n ON n.floor_id = $2 AND n.kind = 'corridor' AND ($3::boolean = false OR n.accessible)
WHERE s.seat_id = $1 AND nav_segment_clear($2, n.position, a.pt)
ORDER BY n.position <-> a.pt
LIMIT 1;

-- name: floorName
SELECT name FROM floor WHERE floor_id=$1;

-- name: connector
SELECT node_id,floor_id,name,kind,ST_X(position) AS x,ST_Y(position) AS y,accessible FROM nav_node WHERE floor_id=$1 AND kind=$2;

-- name: levels
SELECT floor_id,name,level_no,height_m FROM floor ORDER BY level_no;

-- name: origin
SELECT node_id,floor_id,name,kind,ST_X(position) AS x,ST_Y(position) AS y,accessible FROM nav_node WHERE node_id=$1;

-- name: target
SELECT f.floor_id,f.name AS floor_name,s.seat_code FROM seat s
JOIN zone z ON z.zone_id=s.zone_id JOIN floor f ON f.floor_id=z.floor_id WHERE s.seat_id=$1;
