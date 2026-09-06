import json
import os
from utils.logger import get_logger

# Optional import for file locking to allow launcher to run without it
try:
    from filelock import FileLock
    HAS_FILELOCK = True
except ImportError:
    HAS_FILELOCK = False

logger = get_logger(__name__)

class Config:
    _instances = {}

    def __new__(cls, filename='config.json'):
        if filename not in cls._instances:
            instance = super(Config, cls).__new__(cls)
            instance.filename = filename
            instance._config_data = None
            instance.CONFIG_PATH = os.path.join(os.path.dirname(__file__), filename)
            instance.LOCK_PATH = instance.CONFIG_PATH + ".lock"

            # Create default empty config if system.json doesn't exist
            if not os.path.exists(instance.CONFIG_PATH) and filename == 'system.json':
                with open(instance.CONFIG_PATH, 'w') as f:
                    json.dump({}, f)

            instance._load_config()
            cls._instances[filename] = instance
        return cls._instances[filename]

    def _load_config(self):
        if not os.path.exists(self.CONFIG_PATH):
            logger.error(f"Configuration file not found at {self.CONFIG_PATH}")
            raise FileNotFoundError(f"Configuration file not found at {self.CONFIG_PATH}")

        if HAS_FILELOCK:
            lock = FileLock(self.LOCK_PATH)
            with lock:
                self._do_load()
        else:
            self._do_load()

    def reload(self):
        """Public method to force a reload from disk."""
        self._load_config()

    def _do_load(self):
        try:
            with open(self.CONFIG_PATH, 'r') as f:
                self._config_data = json.load(f)
            logger.info(f"Configuration loaded from {self.CONFIG_PATH}")
        except json.JSONDecodeError as e:
            logger.error(f"Error decoding JSON from config file {self.CONFIG_PATH}: {e}")
            raise
        except IOError as e:
            logger.error(f"I/O error reading config file {self.CONFIG_PATH}: {e}")
            raise

    def get(self, key, default=None):
        return self._config_data.get(key, default)

    def __getitem__(self, key):
        return self._config_data[key]

    def __getattr__(self, name):
        if name in self._config_data:
            if isinstance(self._config_data[name], dict):
                return ConfigSection(self._config_data[name], self, name)
            return self._config_data[name]
        raise AttributeError(f"'{type(self).__name__}' object has no attribute '{name}'")

    @property
    def current(self):
        if self.filename != 'config.json':
            return self
        active = self.get('active_profile', 'default')
        profiles = self.get('profiles', {})
        if active in profiles:
            return ConfigSection(profiles[active], self, f"profiles.{active}")

        # If no profiles exist yet or active is missing, fallback to self to avoid crashes during migration
        if 'database' in self._config_data or 'paths' in self._config_data or 'clip' in self._config_data:
            return self

        return ConfigSection({}, self, f"profiles.{active}")

    def _do_save(self):
        """Internal method to perform the actual disk write."""
        try:
            with open(self.CONFIG_PATH, 'w') as f:
                json.dump(self._config_data, f, indent=2)
            logger.info(f"Configuration saved to {self.CONFIG_PATH}")
        except IOError as e:
            logger.error(f"I/O error writing config file {self.CONFIG_PATH}: {e}")
            raise

    def update_section(self, section_key, new_values):
        """Atomically reloads, updates, and saves a section. Supports dot notation for nested keys."""
        def _perform_update():
            self._do_load()
            keys = section_key.split('.')
            target = self._config_data
            for k in keys[:-1]:
                if k not in target or not isinstance(target[k], dict):
                    target[k] = {}
                target = target[k]

            last_key = keys[-1]
            if last_key in target and isinstance(target[last_key], dict):
                target[last_key].update(new_values)
            else:
                target[last_key] = new_values
            self._do_save()

        if HAS_FILELOCK:
            with FileLock(self.LOCK_PATH):
                _perform_update()
        else:
            _perform_update()

        logger.info(f"Updated and Saved config section '{section_key}'")

    def set_value(self, key, value):
        """Atomically set a top level value."""
        def _perform_update():
            self._do_load()
            self._config_data[key] = value
            self._do_save()

        if HAS_FILELOCK:
            with FileLock(self.LOCK_PATH):
                _perform_update()
        else:
            _perform_update()

    def remove_key(self, key):
        """Atomically remove a top level key."""
        def _perform_update():
            self._do_load()
            if key in self._config_data:
                del self._config_data[key]
                self._do_save()

        if HAS_FILELOCK:
            with FileLock(self.LOCK_PATH):
                _perform_update()
        else:
            _perform_update()

    def save_config(self):
        """Manually trigger a save of current in-memory state.
        Usually redundant if update_section is used.
        """
        if HAS_FILELOCK:
            with FileLock(self.LOCK_PATH):
                self._do_save()
        else:
            self._do_save()

class ConfigSection:
    def __init__(self, data, parent_config, section_name):
        self._data = data
        self._parent = parent_config
        self._name = section_name

    def get(self, key, default=None):
        return self._data.get(key, default)

    def __getitem__(self, key):
        return self._data[key]

    def __getattr__(self, name):
        if name in self._data:
            val = self._data[name]
            if isinstance(val, dict):
                return ConfigSection(val, self._parent, f"{self._name}.{name}")
            return val
        raise AttributeError(f"Config section '{self._name}' has no attribute '{name}'")

    def update(self, new_values):
        self._parent.update_section(self._name, new_values)

# Global instances for easy access
config = Config('config.json')
sys_config = Config('system.json')

# --- AUTO MIGRATION LOGIC ---
_needs_save_config = False
_needs_save_sys = False

if config.get('version'):
    sys_config.set_value('version', config.get('version'))
    config.remove_key('version')
    logger.info("Migrated 'version' to system.json")

# Migrate available_models if it exists in config.json under clip
_clip_data = config.get('clip', {})
if 'available_models' in _clip_data:
    sys_config.set_value('available_models', _clip_data['available_models'])
    del _clip_data['available_models']
    config.set_value('clip', _clip_data)
    logger.info("Migrated 'available_models' to system.json")

# Profile Migration Logic
if config.get('database') or config.get('paths') or config.get('clip'):
    logger.info("Migrating legacy config to profiles schema...")
    default_profile = {}

    # Try to determine the name from the database config
    db_name = 'default_db'
    db_config = config.get('database')
    if db_config:
        default_profile['database'] = db_config
        config.remove_key('database')
        if db_config.get('mode') == 'sqlite':
            db_name = db_config.get('path', 'ivs_local.db')
        else:
            db_name = db_config.get('name', 'default_db')

    if config.get('paths'):
        default_profile['paths'] = config.get('paths')
        config.remove_key('paths')
    if config.get('clip'):
        default_profile['clip'] = config.get('clip')
        config.remove_key('clip')

    profiles = config.get('profiles', {})
    profiles[db_name] = default_profile
    config.set_value('profiles', profiles)
    config.set_value('active_profile', db_name)
    logger.info(f"Legacy config migrated to '{db_name}' profile.")

# --- FILTERS MIGRATION & INITIALIZATION ---
# Migrate score_range to filters.score_range
if config.get('score_range'):
    legacy_score_range = config.get('score_range')
    filters = config.get('filters', {})
    if 'score_range' not in filters:
        filters['score_range'] = legacy_score_range
    config.set_value('filters', filters)
    config.remove_key('score_range')
    logger.info("Migrated 'score_range' to filters.score_range")

# Ensure default filters section exists with all sub-sections
filters = config.get('filters', {})
updated_filters = False

if 'score_range' not in filters:
    filters['score_range'] = {'above': 10, 'below': 0}
    updated_filters = True

if 'image_turntable' not in filters:
    filters['image_turntable'] = {
        "sort_mode": "shortest_nearest",
        "max_score": 10,
        "min_score": 0,
        "exclude_none_score": False,
        "max_distance": 2.0,
        "min_distance": 0.0,
        "max_predicted_score": 10.0,
        "min_predicted_score": 0.0,
        "exclude_none_predicted": False,
        "path_filter": ""
    }
    updated_filters = True

if 'path_finder' not in filters:
    filters['path_finder'] = {
        "grid_size": "4x4",
        "min_score": 0,
        "max_score": 10,
        "unscored_only": False,
        "filter_by_date": False,
        "search_query": ""
    }
    updated_filters = True

if 'image_leaderboard' not in filters:
    filters['image_leaderboard'] = {
        "sort_mode": "shortest_nearest",
        "max_score": 10,
        "min_score": 0,
        "exclude_none_score": False,
        "max_distance": 2.0,
        "min_distance": 0.0
    }
    updated_filters = True

if 'vibe_search' not in filters:
    filters['vibe_search'] = {
        "search_mode": "Text Description",
        "sort_mode": "most similar",
        "limit": 20,
        "max_score": 10,
        "min_score": 0,
        "exclude_none_score": False
    }
    updated_filters = True

if 'basic_search' not in filters:
    filters['basic_search'] = {
        "search_query": "",
        "max_score": 10,
        "min_score": 0,
        "exclude_none_score": False
    }
    updated_filters = True

if 'batch_recursive_delete' not in filters:
    filters['batch_recursive_delete'] = {
        "max_score": 10,
        "min_score": 0,
        "exclude_none_score": False
    }
    updated_filters = True

if updated_filters:
    config.set_value('filters', filters)
    logger.info("Initialized default filters in config.json")
