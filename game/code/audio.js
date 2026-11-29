'use strict';

let musicEnable = 1;

// sound effects
const sound_meow = new Sound([.7,.1,600,.05,.1,.1,5,,3,-18,,,,.3,,.05,,.7,.05]); // cat
const sound_meow2 = new Sound([.7,.1,600,.05,.2,.2,5,,3,-18,,,,.3,,.05,,.7,.05]); // cat
const sound_select = new Sound([,.2,900,.01,,.01,2,,18,,500,.01,.01]); // squeek
const sound_jump = new Sound([.5,,250,.05,,,,2,,-40,,,,5]); // jump
const sound_boost = new Sound([,,200,.2,.02,.06,1,2,-15,,-99,,.1,,,.2,,.5,.2]); // boost
const sound_coin = new Sound([1.5,0,110,.02,.01,.2,,.6,,,440,.05,,,,,.03,.6,.03]); // coin
const sound_bubble = new Sound([.9,,80,.01,,.01,,2,-50,,-400,.01,,,25,,,.8,.01,,-1e3]); // bubble
const sound_win = new Sound([2,,630,.02,.2,1,,2,-6,1,,,.12,,,.2,,.5,.2,,-2e3]); // win
const sound_gameOver = new Sound([.6,,300,.01,.2,.7,,2,,,-30,.05,.07,,,.2,.3,,.1]); // game over

///////////////////////////////////////////////////////////////////////////////
// tiny tunes

const drumKick = new Sound([,,99,,,.02,,,,,,,,2]); // drumKick
const drumHat = new Sound([,,1e3,,,.01,4,,,,,,,,,,,,,,4e3]); // drumHat
const piano = new Sound([1,220.5,,,.1,,1,1.5,,,,,,,,,.1]); // piano
const bass = new Sound([,0,55,,,,,.5,,,,,,,,,,.1,.05]); // bass
let beatCount, bassNote, pianoNote, chordNote;

// Sources of music notes that have been handed to the audio engine.
// Tracked so the music can be silenced immediately when muted, paused or
// when leaving the title screen, instead of letting queued notes ring out.
const musicSoundSources = [];

// Play one of the music instruments and remember its source so it can be
// stopped together with the rest of the music. Returns the audio source.
function musicSoundPlay(sound, volume, pitch, randomnessScale, loop)
{
    const source = sound.play(volume, pitch, randomnessScale, loop);
    if (source)
    {
        musicSoundSources.push(source);
        // drop the reference once the note finishes on its own
        source.onended = () =>
        {
            const i = musicSoundSources.indexOf(source);
            i >= 0 && musicSoundSources.splice(i, 1);
        };
    }
    return source;
}

// Stop every music note that is still queued or playing and clear the list.
// Sound effects triggered outside the music system are left untouched.
function musicStop()
{
    for (const source of musicSoundSources)
    {
        source.onended = null;
        try { source.stop(); } // may already have finished on its own
        catch(e) {}
    }
    musicSoundSources.length = 0;
}

function musicStart()
{
    // make sure no notes from a previous music session linger on
    musicStop();
    beatCount = bassNote = pianoNote = chordNote = 0;
}

function musicUpdate()
{
    // The music only runs on the title screen and must follow the game's
    // sound switch (M key) and pause state exactly:
    // - while muted, paused or away from the title screen the beat counter
    //   is frozen and no new notes are generated or queued,
    // - any notes already queued are stopped so nothing plays in the
    //   background, and no backlog accumulates while inactive,
    // - on resume the beat simply continues where it left off.
    if (!titleScreen || !musicEnable || !soundEnable || paused)
    {
        musicSoundSources.length && musicStop();
        return;
    }
    if (frame%8)
        return;

    const skipAhead = 0; // for debugging
    const scale = [0,2,7,4,-3,-5]; // major pentatonic scale

    if (beatCount%32==0) // set new chord
    {
        bassNote = pianoNote = chordNote = beatCount%256 ? chordNote + randSign() : 0;
        //debug && console.log('chord',  chordNote, scale[mod(chordNote,  scale.length)]);
    }

    // hat
    if (beatCount%128 < 96 || skipAhead)
    if (beatCount%2==0 || !randInt(9))
        musicSoundPlay(drumHat, ((beatCount>>1)%4==2 ? .4:.2) - rand(.1));

    // kick
    if (beatCount%4==0)
        musicSoundPlay(drumKick, ((beatCount>>1)%4==0 ? .5:1) - rand(.2));

    // bass line
    if (beatCount >= 32 || skipAhead)
    if (beatCount%2==0 && (beatCount%8==0 || randInt(4)) || !randInt(9))
    {
        const note = scale[mod(bassNote + randSign(), scale.length)];
        musicSoundPlay(bass, .7, 2**(note/12), 0);
    }

    // piano melody
    if (beatCount%256 >= 64 || skipAhead)
    if (beatCount%8==0 || beatCount%2 == 0 && randInt(2))
    {
        const note = scale[mod(pianoNote = randInt(9) ? pianoNote - 1 : randInt(9), scale.length)];
        musicSoundPlay(piano, .15, 2**((note+12)/12), 0);
    }
    ++beatCount;
}
