// Tile index for the time of day: 0 = light/morning (birds), 1 = dark/night
// (crickets). Every level begins at night and brightens to morning once the
// intro dialog is dismissed.
var NIGHT_TILE_INDEX = 1;
var DAY_TILE_INDEX = 0;

var Map = function(game, group, mapName) {
  this.group = group;
  this.map = game.add.tilemap(mapName);
  this.map.addTilesetImage('Tiles', 'tiles_light');
  this.layerBack = this.map.createLayer('Background');
  this.layerBack.scale = {x:2, y:2};
  group.add(this.layerBack);

  this.walls = this.map.createLayer('Walls');
  this.walls.scale = {x:2, y:2};
  group.add(this.walls);

  this.map.addTilesetImage('Good', 'tiles_before');
  this.before = this.map.createLayer('Good');
  this.before.scale = {x:2, y:2};
  group.add(this.before);

  this.map.addTilesetImage('Broken', 'tiles_after');
  this.after = this.map.createLayer('Broken');
  this.after.scale = {x:2, y:2};
  group.add(this.after);

  this.map.addTilesetImage('Bed', 'tiles_bed');
  this.bed = this.map.createLayer('Bed');
  this.bed.scale = {x:2, y:2};
  group.add(this.bed);

  this.map.addTilesetImage('Decor', 'decor');
  this.decor = this.map.createLayer('Decor');
  this.decor.scale = {x:2, y:2};
  group.add(this.decor);

  this.sounds = [game.add.audio("birds"), game.add.audio("crickets")];
  // Night is the starting state of every level: dark tiles + crickets.
  this.currentTileIndex = NIGHT_TILE_INDEX;
  this.setTimeOfDay(NIGHT_TILE_INDEX);
  this.resetObjects();
};

// Reset the map to its initial state: night visuals and ambience, and every
// object in its undisrupted state (nothing destroyed). All state that belongs
// to the map is owned here so the rest of the game never has to know how it is
// stored or undone.
Map.prototype.reset = function() {
  this.setTimeOfDay(NIGHT_TILE_INDEX);
  this.resetObjects();
};

// Put every object back in its initial, undisrupted state. The "after" layer
// is what the level normally draws (intact furniture); the "before" layer holds
// the already-wrecked version, hidden until the player breaks the intact one.
// Clearing alpha on every tile, not just object tiles, matches the state the
// layers start in.
Map.prototype.resetObjects = function() {
  var objectsBefore = this.before.getTiles(0, 0,
                                           this.before.width,
                                           this.before.height);
  for (var i = 0; i < objectsBefore.length; i++) {
    objectsBefore[i].alpha = 0;
  }
  this.before.dirty = true;

  var objectsAfter = this.after.getTiles(0, 0,
                                         this.after.width,
                                         this.after.height);
  for (var i = 0; i < objectsAfter.length; i++) {
    objectsAfter[i].alpha = 1;
  }
  this.after.dirty = true;
};

Map.prototype.switchTiles = function() {
  this.setTimeOfDay(DAY_TILE_INDEX);
};

// Make the map (and its ambience) show a given time of day. Idempotent: calling
// it with the state that is already showing does not restart the audio.
Map.prototype.setTimeOfDay = function(index) {
  var changed = (index !== this.currentTileIndex);
  this.currentTileIndex = index;
  this.setTileset(index);
  // Only restart the ambience on an actual change so reset() cannot bump the
  // sound every time a level is (re)loaded.
  if (!changed && this.sounds[index].isPlaying) {
    return;
  }
  this._stopSounds();
  this._playCurrentSound();
};

// Show the background/wall tileset for a given time of day. Kept separate from
// the sound handling so reset() can jump straight to a known state instead of
// toggling relative to whatever the previous level left behind.
Map.prototype.setTileset = function(index) {
  var tileset = ['tiles_light', 'tiles'][index];
  this.map.addTilesetImage('Tiles', tileset);
  this.layerBack.dirty = true;
  this.walls.dirty = true;
};

Map.prototype._stopSounds = function() {
  for (var i = 0; i < this.sounds.length; i++) {
    if (this.sounds[i].isPlaying) {
      this.sounds[i].stop();
    }
  }
};

Map.prototype._playCurrentSound = function() {
  this.sounds[this.currentTileIndex].play('', 0, 0.05, true);
};

// Count the number of tiles that satisfy a condition
Map.prototype.countTiles = function(layer1, layer2, cond) {
  var count = 0;
  var tiles1 = layer1.getTiles(0, 0, layer1.width, layer1.height);
  var tiles2 = layer2.getTiles(0, 0, layer2.width, layer2.height);
  for (var i = 0; i < tiles1.length; i++) {
    if (cond(tiles1[i], tiles2[i])) {
      count++;
    }
  }
  return count;
};

// Get the position of the bed
// So we can place the player here
Map.prototype.getBed = function() {
  var beds = this.bed.getTiles(0, 0, this.bed.width, this.bed.height);
  for (var i = 0; i < beds.length; i++) {
    if (beds[i].index >= 0) {
      return {x:i % this.map.width, y:Math.floor(i / this.map.width)};
    }
  }
  assert(false);
  return null;
};

Map.prototype.isRealWall = function(grid) {
  var wall = this.map.getTile(grid.x, grid.y, this.walls);
  return wall !== null && wall.index >= 0;
};

Map.prototype.isWall = function(grid) {
  if (this.isRealWall(grid)) {
    return true;
  }
  // Also check already-unbroken items
  // These shouldn't be broken again
  var unbroken = this.map.getTile(grid.x, grid.y, this.before);
  return unbroken !== null && unbroken.index >= 0 && unbroken.alpha > 0;
};

// Returns tile indices for before, after
Map.prototype.destroyAt = function(grid, dir) {
  var object = this.map.getTile(grid.x, grid.y, this.after);
  var isWall = this.isWall(grid);
  // Can only destroy wall-mounted objects from below
  if (object !== null && object.index >= 0 && object.alpha === 1 &&
      (!isWall || dir == 'up')) {
    var indexAfter = object.index;
    object.alpha = 0;
    this.after.dirty = true;
    var objectBefore = this.map.getTile(grid.x, grid.y, this.before);
    var indexBefore = -1;
    if (objectBefore !== null) {
      objectBefore.alpha = 1;
      this.before.dirty = true;
      indexBefore = objectBefore.index;
    }
    //console.log('destroy ' + indexBefore + ':' + indexAfter);
    return [indexBefore, indexAfter];
  }
  return [-1, -1];
};

// Returns tile indices for before, after
Map.prototype.restoreAt = function(grid, dir) {
  var object = this.map.getTile(grid.x, grid.y, this.after);
  var isWall = this.isRealWall(grid);
  // Can only destroy wall-mounted objects from below
  if (object !== null && object.index >= 0 && object.alpha === 0 &&
      (!isWall || dir == 'up')) {
    var indexAfter = object.index;
    object.alpha = 1;
    this.after.dirty = true;
    var objectBefore = this.map.getTile(grid.x, grid.y, this.before);
    var indexBefore = -1;
    if (objectBefore !== null) {
      objectBefore.alpha = 0;
      this.before.dirty = true;
      indexBefore = objectBefore.index;
    }
    //console.log('restore ' + indexBefore + ':' + indexAfter);
    return [indexBefore, indexAfter];
  }
  return [-1, -1];
};

Map.prototype.stop = function() {
  this._stopSounds();
};

// Release everything this map owns so a level change cannot leak stale layers
// or ambience into the next level.
Map.prototype.destroy = function() {
  this._stopSounds();
  var layers = [this.layerBack, this.walls, this.before, this.after,
                this.bed, this.decor];
  for (var i = 0; i < layers.length; i++) {
    if (!layers[i]) {
      continue;
    }
    if (this.group) {
      this.group.remove(layers[i], true, true);
    } else {
      layers[i].destroy();
    }
  }
  for (var j = 0; j < this.sounds.length; j++) {
    this.sounds[j].destroy();
  }
  this.sounds = [];
  this.layerBack = null;
  this.walls = null;
  this.before = null;
  this.after = null;
  this.bed = null;
  this.decor = null;
  this.map = null;
};