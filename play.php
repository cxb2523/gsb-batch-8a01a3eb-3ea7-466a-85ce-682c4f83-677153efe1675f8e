
<?php
//speakerbot backend. this plays audio via a python script on the server (usually something like a raspberry pi)
//i've tried to keep all the code vanilla and old school
//gus mueller, july 12 2019
//////////////////////////////////////////////////////////////


//ini_set('display_errors', 1);
//ini_set('display_startup_errors', 1);
//error_reporting(E_ALL);

//a playback session is tracked in this file (JSON: pid, file, started).
//play.py removes it when it exits; we use it to kill a running playback.
$sessionFile = dirname(__FILE__) . '/.disturbatron_session.json';
$playScript = dirname(__FILE__) . '/play.py';
$pythonBin = 'python'; //use 'python3' if the Pi's default python is python2-less

function json_out($arr) {
	echo json_encode($arr);
	exit;
}

function read_session($sessionFile) {
	if(!file_exists($sessionFile)) {
		return null;
	}
	$data = json_decode(file_get_contents($sessionFile), true);
	if(!is_array($data) || !isset($data['pid'])) {
		return null;
	}
	return $data;
}

function pid_alive($pid) {
	$pid = (int)$pid;
	if($pid <= 0) {
		return false;
	}
	//prefer /proc: it works regardless of which user owns the process
	//(posix_kill($pid, 0) fails with EPERM for root-owned processes and
	//would look the same as "no such process")
	if(file_exists('/proc')) {
		return file_exists('/proc/' . $pid);
	}
	if(function_exists('posix_kill')) {
		return @posix_kill($pid, 0);
	}
	return false;
}

//terminate the current playback session (if any) and wait for it to exit,
//so the relay is released before we return. safe to call with no session.
function terminate_session($sessionFile) {
	$session = read_session($sessionFile);
	if(!$session) {
		@unlink($sessionFile); //remove a corrupt marker, if any
		return array('hadSession'=>false, 'pid'=>null);
	}
	$pid = (int)$session['pid'];
	if(pid_alive($pid)) {
		//ask politely (SIGTERM lets play.py release the relay), then insist
		exec('sudo kill -TERM ' . $pid . ' 2>/dev/null');
		$waited = 0;
		while(pid_alive($pid) && $waited < 5) {
			usleep(200000);
			$waited += 0.2;
		}
		if(pid_alive($pid)) {
			exec('sudo kill -KILL ' . $pid . ' 2>/dev/null');
			usleep(200000);
		}
	}
	//play.py normally removes the marker itself; make sure it is gone even
	//if the process died before it could clean up -- but never remove the
	//marker of a newer session that may have started in the meantime
	if(file_exists($sessionFile)) {
		$current = read_session($sessionFile);
		if(!$current || (int)$current['pid'] == $pid) {
			@unlink($sessionFile);
		}
	}
	return array('hadSession'=>true, 'pid'=>$pid);
}

$file = "";
$blob = "";
$mode = "";

if($_REQUEST && $_REQUEST["file"]) {
	$file = $_REQUEST["file"];
}

if($_POST) {
	$blob = base64_decode(str_replace('^', '+', str_replace("~", "/", $_POST['blob']))); //OMG THESE FUCKING REPLACEMENTS!!!
}

if($_REQUEST && $_REQUEST["mode"]) {
	$mode = $_REQUEST["mode"];
	if($mode=="kill") {
		//terminate the current playback session (this releases the megaphone
		//relay via play.py's cleanup). no more restarting apache, and it is
		//safe to call when nothing is playing.
		$result = terminate_session($sessionFile);
		if($result['hadSession']) {
			json_out(array("message"=>"sound killed", "pid"=>$result['pid']));
		} else {
			json_out(array("message"=>"no active session"));
		}
	} else if($mode=="status") {
		$session = read_session($sessionFile);
		$playing = $session && pid_alive($session['pid']);
		json_out(array("playing"=>$playing ? true : false, "session"=>$playing ? $session : null));
	} else if($mode=="deleteFile") {
		if(is_file($file)) {
			unlink($file);
			echo '{"message":"file deleted"}';
		} else {
			$out = rmdir($file);
			if($out) {
				echo '{"message":"directory deleted"}';
			} else {
				echo '{"error":"directory not deleted. Is it empty?"}';
			}
		}

		die();
	} else if($mode=="saveDirectory") {
		$newDir = $_REQUEST["directoryName"];
		$path = $_REQUEST["path"];
		mkdir($path . "/" . $newDir);
		echo '{"message":"file created:' . $path . "/" . $newDir . '"}';
		exit;
	} else if ($mode=="renameFile") {

		//play.php?mode=renameFile&file=" + encodeURI(filename) + "&newFileName=" + encodeURI(newFileName);
		$extensionArray = explode(".", $file);
		$newFileName = $_REQUEST["newFileName"];
		$newFileNameArray = explode("/", $file);

		if(count($extensionArray) > 1) {
			$extension = "." . $extensionArray[count($extensionArray)-1];
		} else {
			$extension = '';
		}

		$newFileNameArray[count($newFileNameArray)-1] = $newFileName . $extension;
		//this would be for boneheads who don't include the path or extension when they rename:
		$newFileName = join("/", $newFileNameArray);
		//okay, i am a bonehead
		$out = rename($file, $newFileName);
		//echo("DDD") + $out;


		echo '{"message":"file renamed: ' . $newFileName . '}';
		exit;
	} else if ($mode=='browse') { //in case i want to do directory browsing via AJAX
		$path = "";
		if($_REQUEST && $_REQUEST["path"]) {
			$path = $_REQUEST["path"];
		}
		$basePath = 'audio';
		if($path) {
			$dir   =  $path;
			$includeNavUp = true;
		} else {
			$dir   = $basePath;
		}
		//catch all the attempts to browse the rest of the file system
		if(substr(0, 1, $dir) == '1') {
			$dir = substr(1, $dir);
		}
		if(strpos($dir, "..") !== false) {
			die("No haxxo7s allowed!");
		}
		//done catching all those haxxo7s!

		$files = scandir($dir);
		$fileArray = array();
		for($i=0; $i<count($files); $i++) {
			$file = $files[$i];
			$fullPath = $dir . "/" . $file;
			$fileArray[count($fileArray)] = array("name"=>$file, "modified"=>date ("Y-m-d H:i:s", filemtime($fullPath)), "size"=>filesize($fullPath), "directory"=>!is_file($fullPath), "path"=>$fullPath);

		}
		$parentPath = join("/", array_pop(explode("/", $dir)));
		$objOut = array("parentPath"=>$parentPath, "files"=>$fileArray);
		echo json_encode($objOut);
		exit;
	}



}
//a play request starts a new session: terminate whatever was playing first,
//wait for it to release the relay, then launch the new playback in the
//background and record its session so it can be killed later.
if($file!="" && !$blob && !$mode) {
	terminate_session($sessionFile);
	$command = 'sudo ' . $pythonBin . ' ' . escapeshellarg($playScript)
		. ' ' . escapeshellarg($file)
		. ' --session-file ' . escapeshellarg($sessionFile)
		. ' > /dev/null 2>&1 & echo $!';
	$pid = (int)trim(shell_exec($command));
	if($pid > 0) {
		file_put_contents($sessionFile, json_encode(array(
			"pid"=>$pid,
			"file"=>$file,
			"started"=>date('Y-m-d H:i:s')
		)));
		json_out(array("message"=>"playing", "pid"=>$pid, "file"=>$file));
	} else {
		json_out(array("error"=>"could not start playback"));
	}
}

if($blob && $file  && !$mode) {
	//$dir="audio/Custom/";//default
	$dir = $_REQUEST["dir"];
	file_put_contents($dir . '/' . $file, $blob);
	echo '{"message":"uploaded"}';
} else {
	echo '{"message":"done"}';
}
