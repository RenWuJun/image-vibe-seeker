import subprocess
import os
import sys
import psutil
import time
from pathlib import Path

LOCK_FILE = "process.lock"
LOG_FILE = os.path.join("logs", "task_output.log")

def is_process_running(pid):
    """Checks if a process with the given PID is running."""
    try:
        proc = psutil.Process(pid)
        return proc.status() != psutil.STATUS_ZOMBIE
    except psutil.NoSuchProcess:
        return False

def start_task(command_list, env_vars=None):
    """
    Starts a task, writing output to a log file and PID to a lock file.
    Supports injecting custom environment variables (e.g. for database passwords).
    """
    if get_current_task_status():
        return False, "A task is already running."

    # Prepare log file
    os.makedirs("logs", exist_ok=True)
    with open(LOG_FILE, "w", encoding="utf-8") as f:
        f.write(f"--- Starting Task: {' '.join(command_list)} ---\n")

    # Prepare Environment
    current_env = os.environ.copy()
    if env_vars:
        current_env.update(env_vars)

    # Launch process
    full_cmd = [sys.executable] + command_list

    with open(LOG_FILE, "a", encoding="utf-8") as f_out:
        process = subprocess.Popen(
            full_cmd,
            stdout=f_out,
            stderr=subprocess.STDOUT,
            env=current_env, # Inject environment variables here
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == 'nt' else 0
        )

    # Write Lock File
    with open(LOCK_FILE, "w") as f:
        f.write(str(process.pid))

    return True, f"Started with PID {process.pid}"

def get_current_task_status():
    if not os.path.exists(LOCK_FILE):
        return None
    try:
        with open(LOCK_FILE, "r") as f:
            pid = int(f.read().strip())
        if is_process_running(pid):
            return pid, True
        else:
            return pid, False
    except Exception:
        return None

def clear_task():
    if os.path.exists(LOCK_FILE):
        os.remove(LOCK_FILE)

def read_log_tail(n=20):
    if not os.path.exists(LOG_FILE):
        return "Waiting for logs..."
    try:
        with open(LOG_FILE, "r", encoding="utf-8", errors="replace") as f:
            lines = f.readlines()
            return "".join(lines[-n:])
    except Exception as e:
        return f"Error reading log: {e}"

def launch_terminal_task(script_path, args="", db_pass="", db_mode="sqlite", china_mirror="0"):
    """
    Launches a python script in a new visible terminal window (Cross-platform).
    Auto-adapts for Windows, macOS (Darwin), and Linux.
    Returns (success, message).
    """
    python_path = sys.executable
    if os.path.isabs(script_path):
        script_path = os.path.normpath(script_path)
    else:
        script_path = os.path.normpath(os.path.join(os.getcwd(), script_path))

    system = sys.platform

    # Base command that sets environment variables and runs the script
    if system == "win32":
        # Windows cmd.exe style env setting
        # Remove spaces around && to prevent trailing spaces in env vars
        cmd = f'set IVS_DB_PASS={db_pass}&& set IVS_DB_MODE={db_mode}&& set IVS_CHINA_MIRROR={china_mirror}&& "{python_path}" "{script_path}" {args}'
        try:
            os.system(f'start cmd /k "{cmd}"')
            return True, f"Launched {os.path.basename(script_path)} in a new cmd window."
        except Exception as e:
            return False, f"Failed to launch on Windows: {e}"

    elif system == "darwin":
        # macOS Terminal.app style
        cmd = f'export IVS_DB_PASS={db_pass} IVS_DB_MODE={db_mode} IVS_CHINA_MIRROR={china_mirror} && "{python_path}" "{script_path}" {args}'
        # Escape double quotes for AppleScript
        escaped_cmd = cmd.replace('"', '\\"')
        applescript = f'tell application "Terminal" to do script "{escaped_cmd}"'
        try:
            # Run osascript and bring Terminal to front
            os.system(f"osascript -e '{applescript}' -e 'tell application \"Terminal\" to activate'")
            return True, f"Launched {os.path.basename(script_path)} in a new macOS Terminal window."
        except Exception as e:
            return False, f"Failed to launch on macOS: {e}"

    else:
        # Linux / Unix terminal emulators
        cmd = f'export IVS_DB_PASS={db_pass} IVS_DB_MODE={db_mode} IVS_CHINA_MIRROR={china_mirror} && "{python_path}" "{script_path}" {args}'

        # List of terminal emulators to try
        terminals = [
            "x-terminal-emulator",
            "gnome-terminal",
            "konsole",
            "xfce4-terminal",
            "mate-terminal",
            "kitty",
            "alacritty",
            "xterm"
        ]

        launched = False
        for term in terminals:
            if os.system(f"which {term} > /dev/null 2>&1") == 0:
                try:
                    if term == "gnome-terminal":
                        os.system(f'{term} -- bash -c "{cmd}; exec bash" &')
                    else:
                        os.system(f'{term} -e bash -c "{cmd}; exec bash" &')
                    launched = True
                    return True, f"Launched {os.path.basename(script_path)} in {term}."
                except Exception:
                    continue

        if not launched:
            return False, "No compatible terminal emulator found. Please install gnome-terminal, konsole, xterm, or xfce4-terminal."
